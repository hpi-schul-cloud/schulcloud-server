import { ApiProperty } from '@nestjs/swagger';
import { ConsentDocumentResponse } from './consent-document.response';

export class LatestConsentDocumentResponse {
	@ApiProperty({
		type: ConsentDocumentResponse,
		nullable: true,
		description: 'Null if the latest version has no document, the default document of the theme applies then.',
	})
	document: ConsentDocumentResponse | null;

	constructor(document: ConsentDocumentResponse | null) {
		this.document = document;
	}
}
