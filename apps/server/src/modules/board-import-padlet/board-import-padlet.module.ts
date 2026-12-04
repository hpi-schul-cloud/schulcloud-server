import { ConfigurationModule } from '@infra/configuration';
import { BoardImportSourceModule } from '@modules/board-import';
import { Module } from '@nestjs/common';
import { BOARD_IMPORT_PADLET_CONFIG_TOKEN, BoardImportPadletConfig } from './board-import-padlet.config';
import { BoardImportPadletSourceService } from './domain/service/board-import-padlet-source.service';

@Module({
	imports: [
		ConfigurationModule.register(BOARD_IMPORT_PADLET_CONFIG_TOKEN, BoardImportPadletConfig),
		BoardImportSourceModule,
	],
	providers: [BoardImportPadletSourceService],
})
export class BoardImportPadletModule {}
