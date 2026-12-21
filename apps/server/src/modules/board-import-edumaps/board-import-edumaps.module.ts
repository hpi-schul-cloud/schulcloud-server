import { BoardImportSourceModule } from '@modules/board-import';
import { Module } from '@nestjs/common';
import { BoardImportEdumapsReaderService } from './domain/service/board-import-edumaps-reader.service';

@Module({
	imports: [BoardImportSourceModule],
	providers: [BoardImportEdumapsReaderService],
})
export class BoardImportEdumapsModule {}
