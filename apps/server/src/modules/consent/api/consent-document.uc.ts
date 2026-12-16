import { Injectable } from '@nestjs/common';
import { EntityId } from '@shared/domain/types';
import { ConsentDocument, ConsentDocumentService, ConsentType } from '../domain';

@Injectable()
export class ConsentDocumentUc {
	constructor(private readonly consentDocumentService: ConsentDocumentService) {}

	// public like the legacy find: the documents are shown to everyone, also before the login
	public async findLatestDocument(consentType: ConsentType, schoolId?: EntityId): Promise<ConsentDocument | null> {
		const document = await this.consentDocumentService.findLatestDocument(consentType, schoolId);

		return document;
	}
}
