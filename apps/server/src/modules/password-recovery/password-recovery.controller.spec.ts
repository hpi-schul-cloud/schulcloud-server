import { BadRequestException } from '@nestjs/common';
import { InvalidPasswordRecoveryTokenError } from './invalid-password-recovery-token.error';
import type { PasswordRecoveryService } from './password-recovery.service';
import { PasswordRecoveryController } from './password-recovery.controller';

describe('PasswordRecoveryController', () => {
	const requestRecovery = jest.fn();
	const checkToken = jest.fn();
	const resetPassword = jest.fn();
	let controller: PasswordRecoveryController;

	beforeEach(() => {
		jest.clearAllMocks();
		controller = new PasswordRecoveryController({
			requestRecovery,
			checkToken,
			resetPassword,
		} as unknown as PasswordRecoveryService);
	});

	it('delegates recovery requests and token checks to the v3 service', async () => {
		await controller.requestRecovery({ username: 'user@example.org' });
		checkToken.mockResolvedValue({ valid: true });

		await expect(controller.validateToken({ token: 'token' })).resolves.toEqual({ valid: true });
		await expect(controller.checkToken('token')).resolves.toEqual({ valid: true });
		expect(requestRecovery).toHaveBeenCalledWith('user@example.org');
		expect(checkToken).toHaveBeenCalledWith('token');
	});

	it('converts an invalid recovery token into a client error', async () => {
		resetPassword.mockRejectedValue(new InvalidPasswordRecoveryTokenError());

		await expect(controller.resetPassword({ token: 'token', password: 'Password1!' })).rejects.toBeInstanceOf(
			BadRequestException
		);
	});

	it('propagates unexpected reset failures', async () => {
		const failure = new Error('service unavailable');
		resetPassword.mockRejectedValue(failure);

		await expect(controller.resetPassword({ token: 'token', password: 'Password1!' })).rejects.toBe(failure);
	});
});
