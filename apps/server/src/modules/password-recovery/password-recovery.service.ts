import { MailService } from '@infra/mail';
import { AccountService } from '@modules/account';
import { UserService } from '@modules/user';
import { Inject, Injectable } from '@nestjs/common';
import { isDisposableEmail } from 'disposable-email-domains-js';
import { randomBytes } from 'node:crypto';
import { PASSWORD_RECOVERY_CONFIG_TOKEN, PasswordRecoveryConfig } from './password-recovery.config';
import { InvalidPasswordRecoveryTokenError } from './invalid-password-recovery-token.error';
import { PasswordRecoveryRepo } from './password-recovery.repo';

const RECOVERY_TOKEN_LIFETIME_MS = 6 * 60 * 60 * 1000;

@Injectable()
export class PasswordRecoveryService {
	constructor(
		private readonly accountService: AccountService,
		private readonly userService: UserService,
		private readonly mailService: MailService,
		private readonly recoveryRepo: PasswordRecoveryRepo,
		@Inject(PASSWORD_RECOVERY_CONFIG_TOKEN) private readonly config: PasswordRecoveryConfig
	) {}

	public async requestRecovery(username: string): Promise<void> {
		const normalizedUsername = username.trim().toLowerCase();
		if (this.config.blockDisposableEmail && isDisposableEmail(normalizedUsername)) {
			return;
		}

		const [accounts] = await this.accountService.searchByUsernameExactMatch(normalizedUsername);
		const account = accounts[0];
		if (!account?.userId) {
			return;
		}

		const user = await this.userService.findByIdOrNull(account.userId);
		if (!user?.email) {
			return;
		}

		const now = new Date();
		const token = randomBytes(24).toString('base64url');
		await this.recoveryRepo.create(account.id, token, now);
		await this.recoveryRepo.invalidateUnusedForAccount(account.id, token, now);

		const host = this.config.host.replace(/\/$/, '');
		const recoveryLink = `${host}/pwrecovery#token=${token}`;
		const plainTextContent = [
			`Sehr geehrte/r ${user.firstName} ${user.lastName},`,
			'',
			'Sie haben eine Passwort-Wiederherstellung angefordert. Über den folgenden Link können Sie ein neues Passwort festlegen:',
			'',
			recoveryLink,
			'',
			'Bitte beachten Sie: Der Link ist nur sechs Stunden gültig. Danach müssen Sie einen neuen Link anfordern.',
			'',
			'Mit freundlichen Grüßen',
			`Ihr ${this.config.title} Team`,
		].join('\n');

		await this.mailService.send({
			recipients: [user.email],
			from: this.config.sender,
			mail: {
				subject: `Passwort zurücksetzen für die ${this.config.title}`,
				plainTextContent,
			},
		});
	}

	public async checkToken(token: string): Promise<{ valid: boolean }> {
		const recovery = await this.recoveryRepo.findByToken(token);
		if (!recovery || recovery.changed !== false) {
			return { valid: false };
		}

		const createdAt = recovery.createdAt instanceof Date ? recovery.createdAt.getTime() : NaN;
		const age = Date.now() - createdAt;
		return { valid: Number.isFinite(createdAt) && age >= 0 && age < RECOVERY_TOKEN_LIFETIME_MS };
	}

	public async resetPassword(token: string, password: string): Promise<void> {
		const existing = await this.recoveryRepo.findByToken(token);
		if (!existing) {
			throw new InvalidPasswordRecoveryTokenError();
		}

		const account = await this.accountService.findById(existing.account).catch(() => null);
		if (!account) {
			throw new InvalidPasswordRecoveryTokenError();
		}

		const now = new Date();
		const oldestValidDate = new Date(now.getTime() - RECOVERY_TOKEN_LIFETIME_MS);
		const consumed = await this.recoveryRepo.consumeIfUsable(token, oldestValidDate, now);
		if (!consumed) {
			throw new InvalidPasswordRecoveryTokenError();
		}

		await this.accountService.updatePassword(consumed.account, password);
	}
}
