import { BoardImportSourceModule } from '@modules/board-import';
import { Module } from '@nestjs/common';
import { BoardImportEdumapsSourceService } from './domain/service/board-import-edumaps-source.service';

@Module({
	imports: [BoardImportSourceModule],
	providers: [BoardImportEdumapsSourceService],
})
export class BoardImportEdumapsModule {}
