import { ConfigurationModule } from '@infra/configuration';
import { defineConfig } from '@mikro-orm/core';
import { ReflectMetadataProvider } from '@mikro-orm/decorators/legacy';
import { MikroORM, MongoDriver } from '@mikro-orm/mongodb';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import { DynamicModule, Module, OnModuleInit } from '@nestjs/common';
import { findOneOrFailHandler } from '@shared/common/database-error.handler';
import { DatabaseConfig } from './database.config';
import { DatabaseModuleOptions } from './interfaces/database-module.options';

@Module({})
export class DatabaseModule implements OnModuleInit {
	constructor(private readonly orm: MikroORM) {}

	public static register(options: DatabaseModuleOptions): DynamicModule {
		return {
			module: DatabaseModule,
			imports: [
				MikroOrmModule.forRootAsync({
					driver: MongoDriver,
					useFactory: (config: DatabaseConfig) =>
						defineConfig({
							metadataProvider: ReflectMetadataProvider,
							findOneOrFailHandler,
							driver: MongoDriver,
							clientUrl: config.dbUrl,
							password: config.dbPassword,
							user: config.dbUsername,
							entities: options.entities,
							ensureIndexes: config.dbEnsureIndexes,
							allowGlobalContext: config.dbAllowGlobalContext,
							debug: config.dbDebug,
							migrations: options.migrationOptions,
						}),
					inject: [options.configInjectionToken],
					imports: [ConfigurationModule.register(options.configInjectionToken, options.configConstructor)],
				}),
			],
			providers: [],
		};
	}

	// MikroORM 7 connects on the first query. Connect on startup instead, so that a missing database
	// stops the app and the indexes exist before the first request, as with MikroORM 6.
	public async onModuleInit(): Promise<void> {
		await this.orm.connect();

		const connection = await this.orm.checkConnection();
		if (!connection.ok) {
			throw new Error(`Database connection failed: ${connection.reason}`, { cause: connection.error });
		}
	}
}
