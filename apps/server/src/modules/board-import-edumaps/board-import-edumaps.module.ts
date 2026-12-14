import { BoardImportSourceModule } from '@modules/board-import';
import { Module } from '@nestjs/common';
import { BoardImportEdumapsReaderService } from './domain/service/board-import-edumaps-reader.service';
import { BoardImportEdumapsSourceService } from './domain/service/board-import-edumaps-source.service';

@Module({
	imports: [BoardImportSourceModule],
	providers: [BoardImportEdumapsSourceService, BoardImportEdumapsReaderService],
})
export class BoardImportEdumapsModule {}
