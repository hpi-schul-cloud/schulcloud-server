import { createMock } from '@golevelup/ts-jest';
import { JWT_WHITELIST_VALKEY_CLIENT, JwtWhitelistModule } from '@infra/jwt-whitelist';
import { type StorageClient } from '@infra/valkey-client';
import { Test } from '@nestjs/testing';
import { HealthApiModule } from './health-api.module';
import { HEALTH_CONFIG_TOKEN } from './health.config';
import { HEALTH_SESSION_STORAGE_CLIENT } from './health.constants';
import { HealthCheckRepo } from './repo';
import { HealthUC } from './uc';

describe(HealthApiModule.name, () => {
	it('reports a failure on the client supplied by the main application', async () => {
		const client = createMock<StorageClient>();
		const app = await Test.createTestingModule({ imports: [HealthApiModule.registerWithSessionStorage(client)] })
			.overrideProvider(HealthCheckRepo)
			.useValue(createMock<HealthCheckRepo>())
			.overrideProvider(HEALTH_CONFIG_TOKEN)
			.useValue({ excludeMongoDB: true, excludeSessionStorage: false })
			.compile();
		try {
			expect(app.get(HEALTH_SESSION_STORAGE_CLIENT)).toBe(client);
			client.set.mockRejectedValueOnce(new Error('Valkey unavailable'));
			const health = await app.get(HealthUC).checkOverallHealth();
			expect(health.isPassed()).toBe(false);
			expect(client.set).toHaveBeenCalledTimes(1);
		} finally {
			await app.close();
		}
	});

	it('shares one JWT client with the worker even across multiple registrations', async () => {
		const app = await Test.createTestingModule({
			imports: [
				JwtWhitelistModule.register(),
				JwtWhitelistModule.register(),
				HealthApiModule.registerWithJwtWhitelist(),
			],
		})
			.overrideProvider(HealthCheckRepo)
			.useValue(createMock<HealthCheckRepo>())
			.compile();
		try {
			const clients = app.get<StorageClient>(JWT_WHITELIST_VALKEY_CLIENT, { each: true });
			expect(clients).toHaveLength(1);
			expect(app.get(HEALTH_SESSION_STORAGE_CLIENT)).toBe(clients[0]);
		} finally {
			await app.close();
		}
	});
});
