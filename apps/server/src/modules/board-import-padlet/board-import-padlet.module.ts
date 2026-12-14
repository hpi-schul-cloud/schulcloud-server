import { ConfigurationModule } from '@infra/configuration';
import { BoardImportSourceModule } from '@modules/board-import';
import { Module } from '@nestjs/common';
import { BOARD_IMPORT_PADLET_CONFIG_TOKEN, BoardImportPadletConfig } from './board-import-padlet.config';
import { BoardImportPadletReaderService } from './domain/service/board-import-padlet-reader.service';
import { BoardImportPadletSourceService } from './domain/service/board-import-padlet-source.service';

@Module({
	imports: [
		ConfigurationModule.register(BOARD_IMPORT_PADLET_CONFIG_TOKEN, BoardImportPadletConfig),
		BoardImportSourceModule,
	],
	providers: [BoardImportPadletSourceService, BoardImportPadletReaderService],
})
export class BoardImportPadletModule {}
