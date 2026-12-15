import { DATABASE_CONFIG_TOKEN, DatabaseConfig, DatabaseModule } from '@infra/database';
import { HealthApiModule, HealthEntities } from '@modules/health';
import { JWT_WHITELIST_VALKEY_CLIENT } from '@infra/jwt-whitelist';
import { type StorageClient } from '@infra/valkey-client';
import { type DynamicModule, type INestApplicationContext, Module } from '@nestjs/common';

@Module({})
export class InternalServerModule {
	public static register(app: INestApplicationContext, { withMongoDB } = { withMongoDB: true }): DynamicModule {
		const sessionStorage = app.get<StorageClient>(JWT_WHITELIST_VALKEY_CLIENT);
		const imports: DynamicModule[] = [HealthApiModule.registerWithSessionStorage(sessionStorage, withMongoDB)];
		if (withMongoDB) {
			imports.push(
				DatabaseModule.register({
					configInjectionToken: DATABASE_CONFIG_TOKEN,
					configConstructor: DatabaseConfig,
					entities: HealthEntities,
				})
			);
		}

		return {
			module: InternalServerModule,
			imports,
		};
	}
}
