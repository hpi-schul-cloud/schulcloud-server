import { ConfigurationModule } from '@infra/configuration';
import { LoggerModule } from '@infra/logger';
import { Module } from '@nestjs/common';
import { BoardImportAmqpModule } from './board-import-amqp.module';
import { BoardImportSourceModule } from './board-import-source.module';
import {
	BOARD_IMPORT_CONFIG_TOKEN,
	BOARD_IMPORT_SOURCE_CHECK_CONFIG_TOKEN,
	BoardImportConfig,
	BoardImportSourceCheckConfig,
} from './board-import.config';
import {
	BOARD_IMPORT_JOB_REPO,
	BoardImportJobService,
	BoardImportSourceCheckLimitService,
	BoardImportSourceCheckService,
} from './domain';
import {
	BoardImportJobMetricsService,
	BoardImportOpenJobsMetricsService,
	BoardImportSourceCheckMetricsService,
} from './metrics';
import { BoardImportJobMikroOrmRepo } from './repo/mikro-orm';

@Module({
	imports: [
		ConfigurationModule.register(BOARD_IMPORT_CONFIG_TOKEN, BoardImportConfig),
		BoardImportAmqpModule,
		ConfigurationModule.register(BOARD_IMPORT_SOURCE_CHECK_CONFIG_TOKEN, BoardImportSourceCheckConfig),
		BoardImportSourceModule,
		LoggerModule,
	],
	providers: [
		{
			provide: BOARD_IMPORT_JOB_REPO,
			useClass: BoardImportJobMikroOrmRepo,
		},
		BoardImportJobService,
		BoardImportJobMetricsService,
		BoardImportOpenJobsMetricsService,
		BoardImportSourceCheckMetricsService,
		BoardImportSourceCheckService,
		BoardImportSourceCheckLimitService,
	],
	exports: [
		BoardImportJobService,
		BoardImportSourceCheckService,
		BoardImportSourceCheckLimitService,
		BoardImportSourceModule,
	],
})
export class BoardImportModule {}
