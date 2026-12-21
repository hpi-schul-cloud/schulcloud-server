import { ConfigurationModule } from '@infra/configuration';
import { BoardImportSourceModule } from '@modules/board-import';
import { Module } from '@nestjs/common';
import { BOARD_IMPORT_PADLET_CONFIG_TOKEN, BoardImportPadletConfig } from './board-import-padlet.config';
import { BoardImportPadletReaderService } from './domain/service/board-import-padlet-reader.service';

@Module({
	imports: [
		ConfigurationModule.register(BOARD_IMPORT_PADLET_CONFIG_TOKEN, BoardImportPadletConfig),
		BoardImportSourceModule,
	],
	providers: [BoardImportPadletReaderService],
})
export class BoardImportPadletModule {}
