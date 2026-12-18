import { ConfigurationModule } from '@infra/configuration';
import { LoggerModule } from '@infra/logger';
import { Module } from '@nestjs/common';
import { BoardImportSourceModule } from './board-import-source.module';
import { BOARD_IMPORT_CONFIG_TOKEN, BoardImportConfig } from './board-import.config';
import { BOARD_IMPORT_JOB_REPO } from './domain/interface';
import { BoardImportJobMetricsService } from './metrics';
import { BoardImportJobMikroOrmRepo } from './repo/mikro-orm';

const configModule = ConfigurationModule.register(BOARD_IMPORT_CONFIG_TOKEN, BoardImportConfig);

@Module({
	imports: [configModule, BoardImportSourceModule, LoggerModule],
	providers: [
		{
			provide: BOARD_IMPORT_JOB_REPO,
			useClass: BoardImportJobMikroOrmRepo,
		},
		BoardImportJobMetricsService,
	],
	exports: [configModule, BOARD_IMPORT_JOB_REPO, BoardImportJobMetricsService],
})
export class BoardImportJobCoreModule {}
