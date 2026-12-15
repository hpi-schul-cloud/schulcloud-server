import { DATABASE_CONFIG_TOKEN, DatabaseConfig, DatabaseModule } from '@infra/database';
import { HealthApiModule, HealthEntities } from '@modules/health';
import { JWT_WHITELIST_VALKEY_CLIENT } from '@infra/jwt-whitelist';
import { type StorageClient } from '@infra/valkey-client';
import { type DynamicModule, type INestApplicationContext, Module } from '@nestjs/common';

@Module({
	imports: [
		DatabaseModule.register({
			configInjectionToken: DATABASE_CONFIG_TOKEN,
			configConstructor: DatabaseConfig,
			entities: HealthEntities,
		}),
	],
})
export class InternalServerModule {
	public static register(app: INestApplicationContext): DynamicModule {
		const sessionStorage = app.get<StorageClient>(JWT_WHITELIST_VALKEY_CLIENT);
		return {
			module: InternalServerModule,
			imports: [HealthApiModule.registerWithSessionStorage(sessionStorage)],
		};
	}
}
