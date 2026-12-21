import { JwtAuthentication } from '@infra/auth-guard';
import { ErrorResponse } from '@infra/error';
import { Controller, Get, UnauthorizedException } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HelpDocumentListResponse, HelpDocumentSectionResponse } from './dto';
import { HelpDocumentsUc } from './help-documents.uc';

@ApiTags('Help')
@JwtAuthentication()
@Controller('help/documents')
export class HelpDocumentsController {
	constructor(private readonly helpDocumentsUc: HelpDocumentsUc) {}

	@ApiOperation({ summary: 'Get the help documents of the instance theme' })
	@ApiResponse({ status: 200, type: HelpDocumentListResponse, description: 'Returns the help document sections.' })
	@ApiResponse({ status: 401, type: UnauthorizedException })
	@ApiResponse({ status: '5XX', type: ErrorResponse })
	@Get()
	public async getHelpDocuments(): Promise<HelpDocumentListResponse> {
		const sections = await this.helpDocumentsUc.getHelpDocuments();
		const response = new HelpDocumentListResponse(sections.map((section) => new HelpDocumentSectionResponse(section)));

		return response;
	}
}
