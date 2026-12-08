import { CommonCartridgeClientsModule } from '@infra/common-cartridge-clients/common-cartridge-clients.module';
import { ConfigurationModule } from '@infra/configuration';
import { JwtIssuerModule } from '@infra/jwt-issuer';
import { LoggerModule } from '@infra/logger';
import { AccountModule } from '@modules/account';
import { UserModule } from '@modules/user';
import { Module } from '@nestjs/common';
import { BoardImportJobConsumer } from './amqp/board-import-job.consumer';
import { BoardImportAmqpModule } from './board-import-amqp.module';
import { BoardImportSourceReaderModule } from './board-import-source-reader.module';
import { BoardImportSourceModule } from './board-import-source.module';
import {
	BOARD_IMPORT_CONFIG_TOKEN,
	BOARD_IMPORT_FILE_CONFIG_TOKEN,
	BOARD_IMPORT_SERVER_API_CONFIG_TOKEN,
	BoardImportConfig,
	BoardImportFileConfig,
	BoardImportServerApiConfig,
} from './board-import.config';
import { BOARD_IMPORT_JOB_REPO } from './domain';
import { BoardImportLinkPreviewService } from './domain/service/board-import-link-preview.service';
import { BoardImportJobProcessService } from './domain/service/board-import-job-process.service';
import { BoardImportFileTransferService } from './domain/service/board-import-file-transfer.service';
import { BoardImportExporterService } from './domain/service/board-import-exporter.service';
import { BoardImportPlannerService } from './domain/service/board-import-planner.service';
import { BoardImportRunnerService } from './domain/service/board-import-runner.service';
import { BoardImportTokenService } from './domain/service/board-import-token.service';
import { BoardImportJobMetricsService } from './metrics';
import { BoardImportJobMikroOrmRepo } from './repo/mikro-orm';

@Module({
	imports: [
		ConfigurationModule.register(BOARD_IMPORT_CONFIG_TOKEN, BoardImportConfig),
		ConfigurationModule.register(BOARD_IMPORT_FILE_CONFIG_TOKEN, BoardImportFileConfig),
		BoardImportSourceModule,
		BoardImportSourceReaderModule,
		BoardImportAmqpModule,
		LoggerModule,
		UserModule,
		AccountModule,
		JwtIssuerModule,
		CommonCartridgeClientsModule.register(BOARD_IMPORT_SERVER_API_CONFIG_TOKEN, BoardImportServerApiConfig),
	],
	providers: [
		{
			provide: BOARD_IMPORT_JOB_REPO,
			useClass: BoardImportJobMikroOrmRepo,
		},
		BoardImportJobProcessService,
		BoardImportJobMetricsService,
		BoardImportRunnerService,
		BoardImportTokenService,
		BoardImportPlannerService,
		BoardImportExporterService,
		BoardImportLinkPreviewService,
		BoardImportFileTransferService,
		BoardImportJobConsumer,
	],
})
export class BoardImportWorkerModule {}
