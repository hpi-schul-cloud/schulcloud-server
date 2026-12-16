import { ApiProperty } from '@nestjs/swagger';

export class ConsentDocumentResponse {
	@ApiProperty({ description: 'The id of the consent version.' })
	id: string;

	@ApiProperty()
	title: string;

	@ApiProperty({ type: Date })
	publishedAt: Date;

	@ApiProperty({ description: 'True for a document of the school, false for the instance-wide document.' })
	isSchoolDocument: boolean;

	@ApiProperty({ description: 'The document as base64 data url.' })
	data: string;

	constructor(document: ConsentDocumentResponse) {
		this.id = document.id;
		this.title = document.title;
		this.publishedAt = document.publishedAt;
		this.isSchoolDocument = document.isSchoolDocument;
		this.data = document.data;
	}
}
