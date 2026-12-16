import { ErrorResponse } from '@infra/error';
import { Controller, Get, HttpStatus, Query } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ApiValidationError } from '@shared/common/error';
import { ConsentDocumentUc } from './consent-document.uc';
import { ConsentDocumentParams, ConsentDocumentResponse, LatestConsentDocumentResponse } from './dto';

@ApiTags('Consent')
@Controller('consent-documents')
export class ConsentDocumentController {
	constructor(private readonly consentDocumentUc: ConsentDocumentUc) {}

	@ApiOperation({
		summary: 'Get the current terms of use or privacy document',
		description:
			'Public. If the school has versions of the type, its latest version decides, otherwise the latest instance-wide version.',
	})
	@ApiResponse({ status: HttpStatus.OK, type: LatestConsentDocumentResponse })
	@ApiResponse({ status: HttpStatus.BAD_REQUEST, type: ApiValidationError })
	@ApiResponse({ status: '5XX', type: ErrorResponse })
	@Get('latest')
	public async getLatestDocument(@Query() params: ConsentDocumentParams): Promise<LatestConsentDocumentResponse> {
		const document = await this.consentDocumentUc.findLatestDocument(params.consentType, params.schoolId);

		const response = new LatestConsentDocumentResponse(document ? new ConsentDocumentResponse(document) : null);

		return response;
	}
}
