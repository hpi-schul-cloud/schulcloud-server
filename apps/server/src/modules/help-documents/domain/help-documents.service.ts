import { Inject, Injectable } from '@nestjs/common';
import { HelpDocumentSectionEmbeddable } from '../entity';
import { HELP_DOCUMENTS_CONFIG_TOKEN, HelpDocumentsConfig } from '../help-documents.config';
import { HelpDocumentsRepo } from '../repo';

@Injectable()
export class HelpDocumentsService {
	constructor(
		private readonly helpDocumentsRepo: HelpDocumentsRepo,
		@Inject(HELP_DOCUMENTS_CONFIG_TOKEN) private readonly config: HelpDocumentsConfig
	) {}

	public async getSectionsOfInstanceTheme(): Promise<HelpDocumentSectionEmbeddable[]> {
		const helpDocument = await this.helpDocumentsRepo.findByTheme(this.config.scTheme);
		const sections = helpDocument?.data ?? [];

		return sections;
	}
}
