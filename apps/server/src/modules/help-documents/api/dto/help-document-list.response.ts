import { ApiProperty } from '@nestjs/swagger';
import { HelpDocumentSectionResponse } from './help-document-section.response';

export class HelpDocumentListResponse {
	@ApiProperty({ type: [HelpDocumentSectionResponse] })
	data: HelpDocumentSectionResponse[];

	constructor(data: HelpDocumentSectionResponse[]) {
		this.data = data;
	}
}
