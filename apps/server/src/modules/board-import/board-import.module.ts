import { ConfigurationModule } from '@infra/configuration';
import { LoggerModule } from '@infra/logger';
import { Module } from '@nestjs/common';
import { BoardImportAmqpModule } from './board-import-amqp.module';
import { BoardImportJobCoreModule } from './board-import-job-core.module';
import { BoardImportSourceModule } from './board-import-source.module';
import { BOARD_IMPORT_SOURCE_CHECK_CONFIG_TOKEN, BoardImportSourceCheckConfig } from './board-import.config';
import { BoardImportJobService, BoardImportSourceCheckLimitService, BoardImportSourceCheckService } from './domain';
import { BoardImportOpenJobsMetricsService, BoardImportSourceCheckMetricsService } from './metrics';

@Module({
	imports: [
		BoardImportJobCoreModule,
		BoardImportAmqpModule,
		ConfigurationModule.register(BOARD_IMPORT_SOURCE_CHECK_CONFIG_TOKEN, BoardImportSourceCheckConfig),
		BoardImportSourceModule,
		LoggerModule,
	],
	providers: [
		BoardImportJobService,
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
