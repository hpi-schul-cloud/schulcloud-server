import { CurrentUser, ICurrentUser, JwtAuthentication } from '@infra/auth-guard';
import { ErrorResponse } from '@infra/error';
import { Body, Controller, HttpCode, HttpStatus, Post, Res } from '@nestjs/common';
import {
	ApiBadRequestResponse,
	ApiForbiddenResponse,
	ApiOkResponse,
	ApiOperation,
	ApiPayloadTooLargeResponse,
	ApiTags,
	ApiTooManyRequestsResponse,
	ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { type Response } from 'express';
import { BoardImportSourceCheckUc } from '../uc';
import { getBoardImportInput } from './board-import-input';
import { BoardImportSourceCheckResponse, BoardImportSourceInputBodyParams } from './dto';
import { BoardImportSourceCheckResponseMapper } from './mapper';

@JwtAuthentication()
@ApiTags('board-import')
@Controller('board-import/source-check')
export class BoardImportSourceCheckController {
	constructor(private readonly boardImportSourceCheckUc: BoardImportSourceCheckUc) {}

	@Post()
	@HttpCode(HttpStatus.OK)
	@ApiOperation({
		summary:
			'Check before the start of an import if the source of a share link or of an export file is readable. The check creates no import job.',
	})
	@ApiOkResponse({ type: BoardImportSourceCheckResponse })
	@ApiBadRequestResponse({
		type: ErrorResponse,
		description:
			'API_VALIDATION_ERROR: the request is not valid. BOARD_IMPORT_LINK_INVALID: the link is not a valid https link to a host name. BOARD_IMPORT_SOURCE_UNKNOWN: the link does not point to a supported source, or the source type does not accept an export file. Other types: the source does not accept the content of the file.',
	})
	@ApiUnauthorizedResponse({ description: 'Request is unauthorized.' })
	@ApiPayloadTooLargeResponse({
		type: ErrorResponse,
		description: 'BOARD_IMPORT_FILE_TOO_LARGE: the content of the file is larger than the source permits.',
	})
	@ApiForbiddenResponse({
		type: ErrorResponse,
		description: 'The board import is disabled, or BOARD_IMPORT_SOURCE_DISABLED: the source is disabled.',
	})
	@ApiTooManyRequestsResponse({
		type: ErrorResponse,
		description:
			'BOARD_IMPORT_SOURCE_CHECK_LIMIT_REACHED: the user made too many checks in the time window, or too many checks of the user run at the same time.',
	})
	public async checkSource(
		@Body() bodyParams: BoardImportSourceInputBodyParams,
		@CurrentUser() currentUser: ICurrentUser,
		@Res({ passthrough: true }) httpResponse: Response
	): Promise<BoardImportSourceCheckResponse> {
		const input = getBoardImportInput(bodyParams);
		// The response closes before its end when the client stops the request. The check then frees its place.
		const requestClosed = new AbortController();
		httpResponse.once('close', () => requestClosed.abort());
		// The client can close the request during the guards, before this listener exists.
		if (httpResponse.closed) {
			requestClosed.abort();
		}
		const result = await this.boardImportSourceCheckUc.checkSource(currentUser.userId, input, requestClosed.signal);
		const response = BoardImportSourceCheckResponseMapper.mapToResponse(result);

		return response;
	}
}
