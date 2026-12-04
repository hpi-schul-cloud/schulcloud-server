import { BoardImportSourceReaderModule } from '@modules/board-import';
import { Module } from '@nestjs/common';
import { BoardImportPadletModule } from './board-import-padlet.module';
import { BoardImportPadletReaderService } from './domain/service/board-import-padlet-reader.service';

@Module({
	imports: [BoardImportPadletModule, BoardImportSourceReaderModule],
	providers: [BoardImportPadletReaderService],
})
export class BoardImportPadletReaderModule {}
