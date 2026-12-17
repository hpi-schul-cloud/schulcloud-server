import { Module, type DynamicModule } from '@nestjs/common';

import { ConfigurationModule } from '@infra/configuration';
import { LoggerModule } from '@infra/logger';
import { JWT_WHITELIST_VALKEY_CLIENT, JwtWhitelistStorageModule } from '@infra/jwt-whitelist';
import { type StorageClient } from '@infra/valkey-client';
import { HealthController } from './controller';
import { HEALTH_SESSION_STORAGE_CLIENT } from './health.constants';
import { HEALTH_CONFIG_TOKEN, HealthConfig } from './health.config';
import { HealthCheckRepo } from './repo';
import { HealthService } from './service';
import { HealthUC } from './uc';

const imports = [LoggerModule, ConfigurationModule.register(HEALTH_CONFIG_TOKEN, HealthConfig)];

@Module({
	imports,
	controllers: [HealthController],
	providers: [HealthUC, { provide: HealthService, useValue: null }],
})
class SessionOnlyHealthModule {}

@Module({
	imports,
	controllers: [HealthController],
	providers: [HealthCheckRepo, HealthService, HealthUC],
})
export class HealthApiModule {
	public static registerWithSessionStorage(client: StorageClient, withMongoDB = true): DynamicModule {
		return {
			module: withMongoDB ? HealthApiModule : SessionOnlyHealthModule,
			providers: [{ provide: HEALTH_SESSION_STORAGE_CLIENT, useValue: client }],
		};
	}

	public static registerWithJwtWhitelist(): DynamicModule {
		return {
			module: HealthApiModule,
			imports: [JwtWhitelistStorageModule],
			providers: [{ provide: HEALTH_SESSION_STORAGE_CLIENT, useExisting: JWT_WHITELIST_VALKEY_CLIENT }],
		};
	}
}
