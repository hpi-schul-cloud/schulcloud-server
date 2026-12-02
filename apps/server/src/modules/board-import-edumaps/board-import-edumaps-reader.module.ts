import { BoardImportSourceReaderModule } from '@modules/board-import';
import { Module } from '@nestjs/common';
import { BoardImportEdumapsModule } from './board-import-edumaps.module';
import { BoardImportEdumapsReaderService } from './domain/service/board-import-edumaps-reader.service';

@Module({
	imports: [BoardImportEdumapsModule, BoardImportSourceReaderModule],
	providers: [BoardImportEdumapsReaderService],
})
export class BoardImportEdumapsReaderModule {}
