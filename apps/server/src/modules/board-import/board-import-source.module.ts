import { ConfigurationModule } from '@infra/configuration';
import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';
import { BOARD_IMPORT_SOURCE_REQUEST_CONFIG_TOKEN, BoardImportSourceRequestConfig } from './board-import.config';
import { BoardImportSourceHttpClientService } from './domain/service/board-import-source-http-client.service';
import { BoardImportSourceReaderRegistryService } from './domain/service/board-import-source-reader-registry.service';
import { BoardImportSourceRegistryService } from './domain/service/board-import-source-registry.service';
import { BoardImportSourceService } from './domain/service/board-import-source.service';

@Module({
	imports: [
		ConfigurationModule.register(BOARD_IMPORT_SOURCE_REQUEST_CONFIG_TOKEN, BoardImportSourceRequestConfig),
		// An own axios instance, so that an interceptor of another module cannot add a header to a request to a source.
		HttpModule.register({}),
	],
	providers: [
		BoardImportSourceRegistryService,
		BoardImportSourceService,
		BoardImportSourceReaderRegistryService,
		BoardImportSourceHttpClientService,
	],
	exports: [
		BoardImportSourceRegistryService,
		BoardImportSourceService,
		BoardImportSourceReaderRegistryService,
		BoardImportSourceHttpClientService,
	],
})
export class BoardImportSourceModule {}
