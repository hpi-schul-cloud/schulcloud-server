import { ConfigurationModule } from '@infra/configuration';
import { type StorageClient } from '@infra/valkey-client';
import { DynamicModule, Module, Type } from '@nestjs/common';
import { JwtWhitelistAdapter } from './adapter';
import { InternalJwtWhitelistConfig } from './interface';
import { DEFAULT_JWT_WHITELIST_CONFIG_TOKEN, DefaultJwtWhitelistConfig } from './jwt-whitelist.config';
import { JWT_WHITELIST_VALKEY_CLIENT } from './jwt-whitelist.constants';
import { JwtWhitelistStorageModule } from './jwt-whitelist-storage.module';

@Module({})
export class JwtWhitelistModule {
	public static register(
		configInjectionToken: string = DEFAULT_JWT_WHITELIST_CONFIG_TOKEN,
		configConstructor: Type<InternalJwtWhitelistConfig> = DefaultJwtWhitelistConfig
	): DynamicModule {
		return {
			module: JwtWhitelistModule,
			imports: [JwtWhitelistStorageModule, ConfigurationModule.register(configInjectionToken, configConstructor)],
			providers: [
				{
					provide: JwtWhitelistAdapter,
					useFactory: (storageClient: StorageClient, config: InternalJwtWhitelistConfig) =>
						new JwtWhitelistAdapter(storageClient, config),
					inject: [JWT_WHITELIST_VALKEY_CLIENT, configInjectionToken],
				},
			],
			exports: [JwtWhitelistAdapter],
		};
	}
}
