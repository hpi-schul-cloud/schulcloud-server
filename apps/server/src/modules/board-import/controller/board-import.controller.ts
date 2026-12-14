import { CurrentUser, ICurrentUser, JwtAuthentication } from '@infra/auth-guard';
import { ErrorResponse } from '@infra/error';
import { BadRequestException, Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import {
	ApiBadRequestResponse,
	ApiConflictResponse,
	ApiCreatedResponse,
	ApiForbiddenResponse,
	ApiNoContentResponse,
	ApiNotFoundResponse,
	ApiOkResponse,
	ApiOperation,
	ApiPayloadTooLargeResponse,
	ApiTags,
	ApiTooManyRequestsResponse,
	ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ApiValidationError } from '@shared/common/error';
import { type BoardImportInput } from '../domain';
import { BoardImportUc } from '../uc';
import {
	BoardImportJobListQueryParams,
	BoardImportJobListResponse,
	BoardImportJobResponse,
	BoardImportJobUrlParams,
	CreateBoardImportJobBodyParams,
} from './dto';
import { BoardImportJobResponseMapper } from './mapper';

@JwtAuthentication()
@ApiTags('board-import')
@Controller('board-import/jobs')
export class BoardImportController {
	constructor(private readonly boardImportUc: BoardImportUc) {}

	@Post()
	@ApiOperation({ summary: 'Start the import of a board from a share link or from an export file.' })
	@ApiCreatedResponse({ type: BoardImportJobResponse })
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
		description: 'BOARD_IMPORT_JOB_LIMIT_REACHED: the user has too many imports that did not end yet.',
	})
	public async startImport(
		@Body() bodyParams: CreateBoardImportJobBodyParams,
		@CurrentUser() currentUser: ICurrentUser
	): Promise<BoardImportJobResponse> {
		const target = { type: bodyParams.targetType, id: bodyParams.targetId };
		const input = this.getInput(bodyParams);
		const job = await this.boardImportUc.startImport(currentUser.userId, input, target);
		const response = BoardImportJobResponseMapper.mapToResponse(job);

		return response;
	}

	@Get()
	@ApiOperation({
		summary:
			'Get the import jobs that the current user started for a room or course and did not hide, the newest first.',
	})
	@ApiOkResponse({ type: BoardImportJobListResponse })
	@ApiBadRequestResponse({ type: ApiValidationError })
	@ApiUnauthorizedResponse({ description: 'Request is unauthorized.' })
	public async getJobs(
		@Query() queryParams: BoardImportJobListQueryParams,
		@CurrentUser() currentUser: ICurrentUser
	): Promise<BoardImportJobListResponse> {
		const target = { type: queryParams.targetType, id: queryParams.targetId };
		const pagination = { skip: queryParams.skip, limit: queryParams.limit };
		const jobs = await this.boardImportUc.getJobs(currentUser.userId, target, pagination);
		const response = BoardImportJobResponseMapper.mapToListResponse(jobs, pagination);

		return response;
	}

	@Get(':jobId')
	@ApiOperation({ summary: 'Get the status of an import job that the current user started.' })
	@ApiOkResponse({ type: BoardImportJobResponse })
	@ApiBadRequestResponse({ type: ApiValidationError })
	@ApiUnauthorizedResponse({ description: 'Request is unauthorized.' })
	@ApiNotFoundResponse({ description: 'The job does not exist or belongs to another user.' })
	public async getJob(
		@Param() urlParams: BoardImportJobUrlParams,
		@CurrentUser() currentUser: ICurrentUser
	): Promise<BoardImportJobResponse> {
		const job = await this.boardImportUc.getJob(currentUser.userId, urlParams.jobId);
		const response = BoardImportJobResponseMapper.mapToResponse(job);

		return response;
	}

	@Post(':jobId/hide')
	@HttpCode(HttpStatus.NO_CONTENT)
	@ApiOperation({
		summary:
			'Hide a failed import job that the current user started. An overdue open job fails and is hidden: a job that did not start is overdue above the maximum age of open jobs, a started job after its maximum duration. The list of jobs leaves out a hidden job. The job is not deleted.',
	})
	@ApiNoContentResponse({ description: 'The job is hidden.' })
	@ApiBadRequestResponse({ type: ApiValidationError })
	@ApiUnauthorizedResponse({ description: 'Request is unauthorized.' })
	@ApiNotFoundResponse({ description: 'The job does not exist or belongs to another user.' })
	@ApiConflictResponse({ description: 'The job is finished, or it is open and not overdue.' })
	public async hideJob(
		@Param() urlParams: BoardImportJobUrlParams,
		@CurrentUser() currentUser: ICurrentUser
	): Promise<void> {
		await this.boardImportUc.hideJob(currentUser.userId, urlParams.jobId);
	}

	private getInput(bodyParams: CreateBoardImportJobBodyParams): BoardImportInput {
		const { link, sourceType, content } = bodyParams;
		if (link !== undefined) {
			if (sourceType !== undefined || content !== undefined) {
				throw new BadRequestException('Give a link or the source type and the content of a file, not both.');
			}

			const linkInput: BoardImportInput = { link };

			return linkInput;
		}
		if (sourceType === undefined || content === undefined) {
			throw new BadRequestException();
		}

		const fileInput: BoardImportInput = { sourceType, content };

		return fileInput;
	}
}
