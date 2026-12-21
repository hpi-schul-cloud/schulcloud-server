import { ErrorResponse } from '@infra/error';
import { Controller, Get, HttpStatus, NotFoundException, Param, Query, StreamableFile } from '@nestjs/common';
import { ApiOperation, ApiProduces, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ApiValidationError } from '@shared/common/error';
import { ConsentDocumentUc } from './consent-document.uc';
import {
	ConsentDocumentFileParams,
	ConsentDocumentFileUrlParams,
	ConsentDocumentParams,
	ConsentDocumentResponse,
	LatestConsentDocumentResponse,
} from './dto';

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

	@ApiOperation({
		summary: 'Get the pdf of a consent version',
		description: 'Public. Sent inline, so the browser opens it in its pdf viewer.',
	})
	@ApiProduces('application/pdf')
	@ApiResponse({ status: HttpStatus.OK, description: 'Returns the pdf.' })
	@ApiResponse({ status: HttpStatus.BAD_REQUEST, type: ApiValidationError })
	@ApiResponse({ status: HttpStatus.NOT_FOUND, type: NotFoundException })
	@ApiResponse({ status: '5XX', type: ErrorResponse })
	@Get(':consentVersionId/file')
	public async getDocumentFile(
		@Param() urlParams: ConsentDocumentFileUrlParams,
		@Query() params: ConsentDocumentFileParams
	): Promise<StreamableFile> {
		const file = await this.consentDocumentUc.getDocumentFile(urlParams.consentVersionId);
		const encodedFileName = encodeURIComponent(params.fileName ?? `${file.title}.pdf`);

		const streamableFile = new StreamableFile(file.data, {
			type: 'application/pdf',
			disposition: `inline; filename="${encodedFileName}"; filename*=UTF-8''${encodedFileName}`,
			length: file.data.length,
		});

		return streamableFile;
	}
}
