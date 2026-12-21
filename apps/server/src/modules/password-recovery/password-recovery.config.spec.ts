import { PasswordRecoveryConfig } from './password-recovery.config';

describe('PasswordRecoveryConfig', () => {
	it('leaves the product title and sender to environment configuration', () => {
		const config = new PasswordRecoveryConfig();

		expect(config.title).toBeUndefined();
		expect(config.sender).toBeUndefined();
		expect(config.blockDisposableEmail).toBe(false);
	});
});
