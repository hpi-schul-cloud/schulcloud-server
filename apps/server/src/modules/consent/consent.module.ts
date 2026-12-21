import { LoggerModule } from '@infra/logger';
import { Module } from '@nestjs/common';
import { ConsentDocumentService } from './domain';
import { Base64FileRepo, ConsentVersionRepo } from './repo';

@Module({
	imports: [LoggerModule],
	providers: [ConsentDocumentService, ConsentVersionRepo, Base64FileRepo],
	exports: [ConsentDocumentService],
})
export class ConsentModule {}
