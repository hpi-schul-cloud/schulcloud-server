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

@Module({
	imports: [LoggerModule, ConfigurationModule.register(HEALTH_CONFIG_TOKEN, HealthConfig)],
	controllers: [HealthController],
	providers: [HealthCheckRepo, HealthService, HealthUC],
})
export class HealthApiModule {
	public static registerWithSessionStorage(client: StorageClient): DynamicModule {
		return {
			module: HealthApiModule,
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
