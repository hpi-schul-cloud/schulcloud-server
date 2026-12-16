import { Injectable } from '@nestjs/common';
import { EntityId } from '@shared/domain/types';
import { ConsentDocument, ConsentDocumentFile, ConsentDocumentService, ConsentType } from '../domain';

// public like the legacy find and base64Files get: the documents are shown to everyone, also before the login
@Injectable()
export class ConsentDocumentUc {
	constructor(private readonly consentDocumentService: ConsentDocumentService) {}

	public async findLatestDocument(consentType: ConsentType, schoolId?: EntityId): Promise<ConsentDocument | null> {
		const document = await this.consentDocumentService.findLatestDocument(consentType, schoolId);

		return document;
	}

	public async getDocumentFile(consentVersionId: EntityId): Promise<ConsentDocumentFile> {
		const file = await this.consentDocumentService.getDocumentFile(consentVersionId);

		return file;
	}
}
