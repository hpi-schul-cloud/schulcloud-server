import type { FeathersServiceProvider } from '@infra/feathers';
import { BadRequestException } from '@nestjs/common';
import { PasswordRecoveryController } from './password-recovery.controller';

describe('PasswordRecoveryController', () => {
	const create = jest.fn();
	const get = jest.fn();
	const getService = jest.fn();
	let controller: PasswordRecoveryController;

	beforeEach(() => {
		jest.clearAllMocks();
		getService.mockImplementation((path: string) => (path === 'passwordRecovery' ? { create, get } : { create }));
		controller = new PasswordRecoveryController({ getService } as unknown as FeathersServiceProvider);
	});

	it('normalizes and submits a request without returning account details', async () => {
		create.mockResolvedValue({ success: 'success' });

		await expect(controller.requestRecovery({ username: '  USER@example.org  ' })).resolves.toBeUndefined();

		expect(getService).toHaveBeenCalledWith('passwordRecovery');
		expect(create).toHaveBeenCalledWith({ username: 'user@example.org' });
	});

	it('returns the same successful response when no account can receive an email', async () => {
		create.mockRejectedValue({ code: 404 });

		await expect(controller.requestRecovery({ username: 'missing@example.org' })).resolves.toBeUndefined();

		create.mockRejectedValue({ code: 400, message: 'EMAIL_DOMAIN_BLOCKED' });
		await expect(controller.requestRecovery({ username: 'blocked@example.org' })).resolves.toBeUndefined();
	});

	it('does not hide unexpected recovery request failures', async () => {
		const failure = new Error('service unavailable');
		create.mockRejectedValue(failure);

		await expect(controller.requestRecovery({ username: 'user@example.org' })).rejects.toBe(failure);

		create.mockRejectedValue('unexpected failure');
		await expect(controller.requestRecovery({ username: 'user@example.org' })).rejects.toBe('unexpected failure');
	});

	it('marks a fresh unused token as valid', async () => {
		get.mockResolvedValue({ changed: false, createdAt: new Date().toISOString() });

		await expect(controller.checkToken('token')).resolves.toEqual({ valid: true });
	});

	it('marks a fresh unused token with a Date createdAt as valid', async () => {
		get.mockResolvedValue({ changed: false, createdAt: new Date() });

		await expect(controller.checkToken('token')).resolves.toEqual({ valid: true });
	});

	it('marks an expired, used, or unknown token as invalid', async () => {
		get.mockResolvedValueOnce({ changed: false, createdAt: new Date(Date.now() - 7 * 60 * 60 * 1000).toISOString() });
		await expect(controller.checkToken('expired')).resolves.toEqual({ valid: false });

		get.mockResolvedValueOnce({ changed: true, createdAt: new Date().toISOString() });
		await expect(controller.checkToken('used')).resolves.toEqual({ valid: false });

		get.mockResolvedValueOnce(null);
		await expect(controller.checkToken('unknown')).resolves.toEqual({ valid: false });

		get.mockRejectedValueOnce({ code: 404 });
		await expect(controller.checkToken('not-found')).resolves.toEqual({ valid: false });

		get.mockResolvedValueOnce({ changed: false });
		await expect(controller.checkToken('malformed')).resolves.toEqual({ valid: false });

		get.mockRejectedValueOnce({ code: 500 });
		await expect(controller.checkToken('service-error')).rejects.toEqual({ code: 500 });
	});

	it('submits the token and password to the existing reset service', async () => {
		create.mockResolvedValue(undefined);

		await expect(controller.resetPassword({ token: 'token', password: 'new-password' })).resolves.toBeUndefined();

		expect(getService).toHaveBeenCalledWith('passwordRecovery/reset');
		expect(create).toHaveBeenCalledWith({ resetId: 'token', password: 'new-password' });
	});

	it('reports a used or expired token as a client error after reset is attempted', async () => {
		create.mockRejectedValue({ name: 'SilentError' });

		await expect(controller.resetPassword({ token: 'token', password: 'new-password' })).rejects.toBeInstanceOf(
			BadRequestException
		);

		const failure = new Error('service unavailable');
		create.mockRejectedValue(failure);
		await expect(controller.resetPassword({ token: 'token', password: 'new-password' })).rejects.toBe(failure);
	});
});
