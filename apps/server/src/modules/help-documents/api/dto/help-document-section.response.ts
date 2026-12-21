import { ApiProperty } from '@nestjs/swagger';

export class HelpDocumentSectionResponse {
	@ApiProperty()
	title: string;

	@ApiProperty({ description: 'HTML content with links to the documents' })
	content: string;

	constructor(section: HelpDocumentSectionResponse) {
		this.title = section.title;
		this.content = section.content;
	}
}
