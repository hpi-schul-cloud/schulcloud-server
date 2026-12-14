import { ConfigurationModule } from '@infra/configuration';
import { Module } from '@nestjs/common';
import { HelpDocumentsService } from './domain';
import { HELP_DOCUMENTS_CONFIG_TOKEN, HelpDocumentsConfig } from './help-documents.config';
import { HelpDocumentsRepo } from './repo';

@Module({
	imports: [ConfigurationModule.register(HELP_DOCUMENTS_CONFIG_TOKEN, HelpDocumentsConfig)],
	providers: [HelpDocumentsService, HelpDocumentsRepo],
	exports: [HelpDocumentsService],
})
export class HelpDocumentsModule {}
