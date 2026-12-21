import { type MailService } from '@infra/mail';
import { type Account, type AccountService } from '@modules/account';
import { type UserService } from '@modules/user';
import { type PasswordRecoveryConfig } from './password-recovery.config';
import { type PasswordRecoveryRepo, type PasswordRecoveryRecord } from './password-recovery.repo';
import { InvalidPasswordRecoveryTokenError } from './invalid-password-recovery-token.error';
import { PasswordRecoveryService } from './password-recovery.service';

describe('PasswordRecoveryService', () => {
	const accountService = {
		searchByUsernameExactMatch: jest.fn(),
		findById: jest.fn(),
		updatePassword: jest.fn(),
	};
	const userService = { findByIdOrNull: jest.fn() };
	const mailService = { send: jest.fn() };
	const recoveryRepo = {
		findByToken: jest.fn(),
		create: jest.fn(),
		invalidateUnusedForAccount: jest.fn(),
		consumeIfUsable: jest.fn(),
	};
	const config = {
		host: 'https://school.example.org/',
		title: 'Schul-Cloud',
		sender: 'noreply@example.org',
		blockDisposableEmail: false,
	} as PasswordRecoveryConfig;
	let service: PasswordRecoveryService;

	beforeEach(() => {
		jest.clearAllMocks();
		config.blockDisposableEmail = false;
		service = new PasswordRecoveryService(
			accountService as unknown as AccountService,
			userService as unknown as UserService,
			mailService as unknown as MailService,
			recoveryRepo as unknown as PasswordRecoveryRepo,
			config
		);
	});

	it('returns the same response without sending mail when the account does not exist', async () => {
		accountService.searchByUsernameExactMatch.mockResolvedValue([[], 0]);

		await expect(service.requestRecovery(' MISSING@example.org ')).resolves.toBeUndefined();
		expect(accountService.searchByUsernameExactMatch).toHaveBeenCalledWith('MISSING@example.org');
		expect(mailService.send).not.toHaveBeenCalled();
	});

	it('returns the same response without looking up blocked disposable email addresses', async () => {
		config.blockDisposableEmail = true;

		await expect(service.requestRecovery('user@mailinator.com')).resolves.toBeUndefined();
		expect(accountService.searchByUsernameExactMatch).not.toHaveBeenCalled();
		expect(mailService.send).not.toHaveBeenCalled();
	});

	it('does not send email when the account has no user email', async () => {
		accountService.searchByUsernameExactMatch.mockResolvedValue([
			[{ id: 'account-id', userId: 'user-id' } as Account],
			1,
		]);
		userService.findByIdOrNull.mockResolvedValue(null);

		await expect(service.requestRecovery('user@example.org')).resolves.toBeUndefined();
		expect(recoveryRepo.create).not.toHaveBeenCalled();
		expect(mailService.send).not.toHaveBeenCalled();
	});

	it('creates a v3 recovery token and sends a link using the existing recovery URL', async () => {
		accountService.searchByUsernameExactMatch.mockResolvedValue([
			[{ id: 'account-id', userId: 'user-id' } as Account],
			1,
		]);
		userService.findByIdOrNull.mockResolvedValue({
			email: 'user@example.org',
			firstName: 'Ada',
			lastName: 'Lovelace',
		});

		await service.requestRecovery(' User@example.org ');

		expect(accountService.searchByUsernameExactMatch).toHaveBeenCalledWith('User@example.org');
		expect(recoveryRepo.create).toHaveBeenCalledWith(
			'account-id',
			expect.stringMatching(/^[\w-]{32}$/),
			expect.any(Date)
		);
		const [, token] = recoveryRepo.create.mock.calls[0];
		expect(recoveryRepo.invalidateUnusedForAccount).toHaveBeenCalledWith('account-id', token, expect.any(Date));
		expect(mailService.send).toHaveBeenCalledWith({
			recipients: ['user@example.org'],
			from: 'noreply@example.org',
			mail: {
				subject: 'Passwort zurücksetzen für die Schul-Cloud',
				plainTextContent: expect.stringContaining(`https://school.example.org/pwrecovery#token=${token}`),
			},
		});
	});

	it('checks token expiry and one-time use from the shared legacy collection', async () => {
		recoveryRepo.findByToken.mockResolvedValueOnce({ changed: false, createdAt: new Date() });
		await expect(service.checkToken('fresh')).resolves.toEqual({ valid: true });

		recoveryRepo.findByToken.mockResolvedValueOnce({
			changed: false,
			createdAt: new Date(Date.now() - 7 * 60 * 60 * 1000),
		});
		await expect(service.checkToken('expired')).resolves.toEqual({ valid: false });

		recoveryRepo.findByToken.mockResolvedValueOnce({ changed: true, createdAt: new Date() });
		await expect(service.checkToken('used')).resolves.toEqual({ valid: false });

		recoveryRepo.findByToken.mockResolvedValueOnce({ changed: false, createdAt: new Date().toISOString() });
		await expect(service.checkToken('malformed-date')).resolves.toEqual({ valid: false });

		recoveryRepo.findByToken.mockResolvedValueOnce(null);
		await expect(service.checkToken('unknown')).resolves.toEqual({ valid: false });
	});

	it('consumes a valid token and updates the password through the v3 account service', async () => {
		const record = { account: 'account-id', token: 'legacy-token', changed: false } as PasswordRecoveryRecord;
		recoveryRepo.findByToken.mockResolvedValue(record);
		accountService.findById.mockResolvedValue({ id: 'account-id' });
		recoveryRepo.consumeIfUsable.mockResolvedValue(record);

		await service.resetPassword('legacy-token', 'ValidPass1!');

		expect(recoveryRepo.consumeIfUsable).toHaveBeenCalledWith('legacy-token', expect.any(Date), expect.any(Date));
		expect(accountService.updatePassword).toHaveBeenCalledWith('account-id', 'ValidPass1!');
	});

	it('rejects invalid, expired, or already-used tokens without changing the account password', async () => {
		recoveryRepo.findByToken.mockResolvedValue({ account: 'account-id', token: 'token' });
		accountService.findById.mockResolvedValue({ id: 'account-id' });
		recoveryRepo.consumeIfUsable.mockResolvedValue(null);

		await expect(service.resetPassword('token', 'ValidPass1!')).rejects.toBeInstanceOf(
			InvalidPasswordRecoveryTokenError
		);
		expect(accountService.updatePassword).not.toHaveBeenCalled();
	});

	it('rejects missing tokens and tokens whose account no longer exists', async () => {
		recoveryRepo.findByToken.mockResolvedValueOnce(null);
		await expect(service.resetPassword('missing', 'ValidPass1!')).rejects.toBeInstanceOf(
			InvalidPasswordRecoveryTokenError
		);

		recoveryRepo.findByToken.mockResolvedValueOnce({ account: 'deleted-account', token: 'token' });
		accountService.findById.mockRejectedValue(new Error('account not found'));
		await expect(service.resetPassword('token', 'ValidPass1!')).rejects.toBeInstanceOf(
			InvalidPasswordRecoveryTokenError
		);
	});
});
