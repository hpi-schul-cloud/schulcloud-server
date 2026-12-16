import { Logger } from '@infra/logger';
import { Injectable } from '@nestjs/common';
import { EntityId } from '@shared/domain/types';
import { Base64FileRepo, ConsentVersionRepo } from '../repo';
import { ConsentDocument, ConsentType } from './types';

@Injectable()
export class ConsentDocumentService {
	private static readonly PDF_DATA_URL_PREFIX = 'data:application/pdf;base64,';

	constructor(
		private readonly consentVersionRepo: ConsentVersionRepo,
		private readonly base64FileRepo: Base64FileRepo,
		private readonly logger: Logger
	) {}

	/**
	 * Same lookup as the legacy client (termsofuse.js, dataprivacy.js): if the school has versions of the type,
	 * its latest version decides, otherwise the latest instance-wide version.
	 * Returns null if that version has no document, the client then shows the default document of the theme.
	 */
	public async findLatestDocument(consentType: ConsentType, schoolId?: EntityId): Promise<ConsentDocument | null> {
		const schoolVersion = schoolId ? await this.consentVersionRepo.findLatestBySchool(consentType, schoolId) : null;
		const version = schoolVersion ?? (await this.consentVersionRepo.findLatestInstanceWide(consentType));

		if (!version?.consentDataId) {
			return null;
		}

		const file = await this.base64FileRepo.findFileById(version.consentDataId);
		if (!file?.data) {
			// broken data: the version references a file that was deleted or is empty
			this.logger.warning('Consent document file is missing or empty, the default document of the theme is shown', {
				consentVersionId: version.id,
				consentDataId: version.consentDataId,
			});

			return null;
		}

		const document: ConsentDocument = {
			id: version.id,
			title: version.title,
			publishedAt: version.publishedAt,
			isSchoolDocument: schoolVersion !== null,
			data: this.toPdfDataUrl(file.data),
		};

		return document;
	}

	// the uploads store data urls, but the legacy client also accepted plain base64
	private toPdfDataUrl(data: string): string {
		const dataUrl = data.startsWith('data:') ? data : `${ConsentDocumentService.PDF_DATA_URL_PREFIX}${data}`;

		return dataUrl;
	}
}
