import { PasswordRecoveryConfig } from './password-recovery.config';

describe('PasswordRecoveryConfig', () => {
	it('uses the established sender and product title defaults', () => {
		const config = new PasswordRecoveryConfig();

		expect(config.title).toBe('dBildungscloud');
		expect(config.sender).toBe('noreply@dbildungscloud.de');
		expect(config.blockDisposableEmail).toBe(false);
	});
});
