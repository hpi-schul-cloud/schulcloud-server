import { Module } from '@nestjs/common';
import { HelpDocumentsController, HelpDocumentsUc } from './api';
import { HelpDocumentsModule } from './help-documents.module';

@Module({
	imports: [HelpDocumentsModule],
	controllers: [HelpDocumentsController],
	providers: [HelpDocumentsUc],
})
export class HelpDocumentsApiModule {}
