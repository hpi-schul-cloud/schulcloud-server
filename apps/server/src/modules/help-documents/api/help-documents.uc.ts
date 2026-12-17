import { Injectable } from '@nestjs/common';
import { HelpDocumentsService } from '../domain';
import { HelpDocumentSectionEmbeddable } from '../entity';

@Injectable()
export class HelpDocumentsUc {
	constructor(private readonly helpDocumentsService: HelpDocumentsService) {}

	public async getHelpDocuments(): Promise<HelpDocumentSectionEmbeddable[]> {
		const sections = await this.helpDocumentsService.getSectionsOfInstanceTheme();

		return sections;
	}
}
