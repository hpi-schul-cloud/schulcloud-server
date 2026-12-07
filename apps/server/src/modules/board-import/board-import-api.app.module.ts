import { CoreModule } from '@core/core.module';
import { AuthGuardModule, AuthGuardOptions, JWT_AUTH_GUARD_CONFIG_TOKEN, JwtAuthGuardConfig } from '@infra/auth-guard';
import { DATABASE_CONFIG_TOKEN, DatabaseConfig, DatabaseModule } from '@infra/database';
import { BoardImportEdumapsModule } from '@modules/board-import-edumaps/board-import-edumaps.module';
import { BoardImportPadletModule } from '@modules/board-import-padlet/board-import-padlet.module';
import { BoardImportTaskcardsModule } from '@modules/board-import-taskcards/board-import-taskcards.module';
import { User } from '@modules/user';
import { Module } from '@nestjs/common';
import { type NestExpressApplication } from '@nestjs/platform-express';
import { MongoMemoryDatabaseModule } from '@testing/database';
import { BoardImportApiModule } from './board-import-api.module';
import { BOARD_IMPORT_FILE_MAX_SIZE_IN_BYTES } from './domain';
import { API_ENTITIES } from './board-import-api.entity.imports';

// The body is JSON with the content of an export file as text. The escapes of the JSON text can double the size of the
// content, and the other fields of the body need space also.
const BODY_FIELDS_RESERVE = 64 * 1024;
const BOARD_IMPORT_API_BODY_LIMIT = 2 * BOARD_IMPORT_FILE_MAX_SIZE_IN_BYTES + BODY_FIELDS_RESERVE;

export const useBoardImportApiBodyParser = (app: NestExpressApplication): void => {
	app.useBodyParser('json', { limit: BOARD_IMPORT_API_BODY_LIMIT });
};

const imports = [
	CoreModule,
	AuthGuardModule.register([
		{
			option: AuthGuardOptions.JWT,
			configInjectionToken: JWT_AUTH_GUARD_CONFIG_TOKEN,
			configConstructor: JwtAuthGuardConfig,
		},
	]),
	BoardImportApiModule,
	BoardImportTaskcardsModule,
	BoardImportEdumapsModule,
	BoardImportPadletModule,
];

@Module({
	imports: [
		...imports,
		DatabaseModule.register({
			configInjectionToken: DATABASE_CONFIG_TOKEN,
			configConstructor: DatabaseConfig,
			entities: API_ENTITIES,
		}),
	],
})
export class BoardImportApiAppModule {}

@Module({
	imports: [...imports, MongoMemoryDatabaseModule.forRoot({ entities: [User, ...API_ENTITIES] })],
})
export class BoardImportApiTestModule {}
