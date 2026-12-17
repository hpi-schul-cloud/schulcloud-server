import { Logger } from '@infra/logger';
import { Injectable } from '@nestjs/common';
import { NotFoundLoggableException } from '@shared/common/loggable-exception';
import { EntityId } from '@shared/domain/types';
import { Base64FileRepo, ConsentVersionRepo } from '../repo';
import { ConsentDocument, ConsentDocumentFile, ConsentType } from './types';

@Injectable()
export class ConsentDocumentService {
	// the uploads store data urls, the legacy client also accepted plain base64
	private static readonly DATA_URL_PREFIX = /^data:[^,]*;base64,/;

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

		const hasData = await this.base64FileRepo.hasData(version.consentDataId);
		if (!hasData) {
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
		};

		return document;
	}

	public async getDocumentFile(consentVersionId: EntityId): Promise<ConsentDocumentFile> {
		const version = await this.consentVersionRepo.findVersionById(consentVersionId);
		const file = version?.consentDataId ? await this.base64FileRepo.findFileById(version.consentDataId) : null;

		const data = file?.data
			? Buffer.from(file.data.replace(ConsentDocumentService.DATA_URL_PREFIX, ''), 'base64')
			: null;

		// also a data url without content: an empty pdf must not be served
		if (!version || !data?.length) {
			throw new NotFoundLoggableException('ConsentDocumentFile', { consentVersionId });
		}

		const documentFile: ConsentDocumentFile = {
			title: version.title,
			data,
		};

		return documentFile;
	}
}
