import {
	type BoardImportJob,
	BoardImportJobLogReason,
	BoardImportJobRejectedError,
	BoardImportSourceHttpClientService,
	type BoardImportSource,
	BoardImportSourceTemporaryError,
	type BoardImportSourceReader,
	BoardImportSourceReaderRegistryService,
	type BoardImportSourceSummary,
	type IntermediateBoard,
} from '@modules/board-import';
import { HttpStatus, Injectable } from '@nestjs/common';
import { setTimeout as wait } from 'node:timers/promises';
import { BOARD_IMPORT_TASKCARDS_SOURCE_TYPE } from '../../board-import-taskcards.constants';
import {
	hasNotSupportedTaskcardsBoardType,
	isTaskcardsCardFieldNotNeeded,
	mapTaskcardsBoard,
	summarizeTaskcardsBoard,
} from './board-import-taskcards-board';
import { parseTaskcardsLink, type TaskcardsLink } from './board-import-taskcards-link';
import { isJsonObject, type JsonObject } from './taskcards-json';

const VISITOR_QUERY = 'mutation { createVisitor { id noActive } }';
// The query asks only for the fields that the mapping reads, because an error in most fields fails the read. It asks
// for the positions of all board types, because the type is not known before. The comments are left out also,
// because they contain names of other persons.
const BOARD_QUERY =
	'query ($id: String!) { board(id: $id) { id name description type ' +
	'lists { id name position color } ' +
	'cards { id title description link videoConference color enableContract mode ' +
	'attachments { id filename length mimetype downloadLink } ' +
	'kanbanPosition { listId position } worldMapPosition { lat lng } ' +
	'timeLinePosition { position } storyPosition { position } ' +
	'chalkBoardPosition { top left width height connections { fromId toId label } } } } }';
// The list of a card tells if the pinboard gets the section for the cards without a list.
const SUMMARY_QUERY =
	'query ($id: String!) { board(id: $id) { id name type lists { id } cards { id kanbanPosition { listId } } } }';
const VISITOR_HEADER = 'x-token';
const JSON_HEADERS = { 'Content-Type': 'application/json' };
const BOARD_ERROR_CODE = 'BOARD_ERROR';
// The source rejects the query itself. A new attempt sends the same query.
const REQUEST_ERROR_CODES = new Set(['GRAPHQL_PARSE_FAILED', 'GRAPHQL_VALIDATION_FAILED', 'BAD_USER_INPUT']);
// The source builds a download link for each attachment. When it fails for one attachment, the board is complete
// without that link.
const ATTACHMENT_LINK_FIELD = 'downloadLink';
// The mapping reads a card without a map position as a card without coordinates.
const MAP_POSITION_FIELD = 'worldMapPosition';
const STATUS_OK: number = HttpStatus.OK;
const FIRST_REDIRECT_STATUS: number = HttpStatus.AMBIGUOUS;
// The source answers with a conflict when the visitor has the access already.
const ACCESS_EXISTS_STATUS: number = HttpStatus.CONFLICT;
// Directly after the access call, the board query can still answer that the visitor has no access.
const BOARD_QUERY_RETRY_DELAYS_IN_MS = [300, 800];

// Reads a board the same way as the web app of TaskCards does for a visitor. TaskCards has no official interface.
@Injectable()
export class BoardImportTaskcardsReaderService implements BoardImportSourceReader {
	public readonly type = BOARD_IMPORT_TASKCARDS_SOURCE_TYPE;

	constructor(
		private readonly httpClient: BoardImportSourceHttpClientService,
		boardImportSourceReaderRegistryService: BoardImportSourceReaderRegistryService
	) {
		boardImportSourceReaderRegistryService.registerReader(this);
	}

	// Rejects with BoardImportJobRejectedError when the board is not readable with the link or has a type that the
	// import does not support, and with another error when a new attempt can help.
	public async readBoard(job: BoardImportJob, signal: AbortSignal): Promise<IntermediateBoard> {
		const board = await this.readBoardFields(job.source, BOARD_QUERY, signal);
		const intermediateBoard = mapTaskcardsBoard(board, job.source);

		return intermediateBoard;
	}

	// Rejects like readBoard.
	public async readSummary(source: BoardImportSource, signal: AbortSignal): Promise<BoardImportSourceSummary> {
		const board = await this.readBoardFields(source, SUMMARY_QUERY, signal);
		const summary = summarizeTaskcardsBoard(board);

		return summary;
	}

	private async readBoardFields(source: BoardImportSource, query: string, signal: AbortSignal): Promise<JsonObject> {
		if (source.link === undefined) {
			throw this.notReadable();
		}
		const link = parseTaskcardsLink(source.link);
		if (!link) {
			throw new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_LINK_NOT_A_BOARD);
		}

		const visitorId = await this.createVisitor(link, signal);
		if (link.token !== undefined) {
			await this.unlockAccess(link, link.token, visitorId, signal);
		}
		const board = await this.queryBoard(link, visitorId, query, signal);

		return board;
	}

	private async createVisitor(link: TaskcardsLink, signal: AbortSignal): Promise<string> {
		const body = await this.postGraphql(link, { query: VISITOR_QUERY }, undefined, signal);
		const { data } = this.parseJson(body);
		const visitor = isJsonObject(data) ? data.createVisitor : undefined;
		const visitorId = isJsonObject(visitor) ? visitor.id : undefined;

		if (typeof visitorId !== 'string' || visitorId === '') {
			throw this.temporaryError('visitor answer without id');
		}

		return visitorId;
	}

	private async unlockAccess(
		link: TaskcardsLink,
		token: string,
		visitorId: string,
		signal: AbortSignal
	): Promise<void> {
		const path = `/api/boards/${encodeURIComponent(link.boardId)}/permissions/${encodeURIComponent(token)}/accesses`;
		const { status } = await this.post(`${link.baseUrl}${path}`, { password: '' }, visitorId, signal);

		const isSuccess = status >= STATUS_OK && status < FIRST_REDIRECT_STATUS;
		if (!isSuccess && status !== ACCESS_EXISTS_STATUS) {
			throw this.notReadable();
		}
	}

	private async queryBoard(
		link: TaskcardsLink,
		visitorId: string,
		boardQuery: string,
		signal: AbortSignal,
		attempt = 0
	): Promise<JsonObject> {
		const query = { operationName: null, variables: { id: link.boardId }, query: boardQuery };
		const body = await this.postGraphql(link, query, visitorId, signal);
		const answer = this.parseJson(body);

		const board = this.findBoard(answer);
		if (board) {
			if (!this.hasOnlyAcceptedErrors(answer, board)) {
				throw hasNotSupportedTaskcardsBoardType(board)
					? this.notSupportedBoardType()
					: this.temporaryError('board with errors');
			}

			return board;
		}

		const errorCodes = this.getErrorCodes(answer);
		if (!errorCodes.includes(BOARD_ERROR_CODE)) {
			const isNotReadable = errorCodes.length === 0 || errorCodes.some((code) => REQUEST_ERROR_CODES.has(code));
			throw isNotReadable ? this.notReadable() : this.temporaryError('GraphQL error without board');
		}

		const retryDelayInMs = link.token === undefined ? undefined : BOARD_QUERY_RETRY_DELAYS_IN_MS.at(attempt);
		if (retryDelayInMs === undefined) {
			throw this.notReadable();
		}
		await wait(retryDelayInMs, undefined, { signal });
		const boardOfNextAttempt = await this.queryBoard(link, visitorId, boardQuery, signal, attempt + 1);

		return boardOfNextAttempt;
	}

	// An error in a nested field gives the board, with null in that field, and an error entry for that field.
	private findBoard(answer: JsonObject): JsonObject | undefined {
		const board = isJsonObject(answer.data) && isJsonObject(answer.data.board) ? answer.data.board : undefined;

		return board;
	}

	private hasOnlyAcceptedErrors(answer: JsonObject, board: JsonObject): boolean {
		const errors: unknown[] = Array.isArray(answer.errors) ? answer.errors : [];
		const hasOnlyAcceptedErrors = errors.every(
			(error) => isJsonObject(error) && Array.isArray(error.path) && this.isAcceptedErrorPath(error.path, board)
		);

		return hasOnlyAcceptedErrors;
	}

	private isAcceptedErrorPath(path: unknown[], board: JsonObject): boolean {
		const [boardField, cards, cardIndex, ...pathInCard] = path;
		const isCardPath = boardField === 'board' && cards === 'cards' && typeof cardIndex === 'number';
		const isAcceptedErrorPath =
			isCardPath &&
			(this.isAttachmentLinkPath(pathInCard) ||
				pathInCard[0] === MAP_POSITION_FIELD ||
				isTaskcardsCardFieldNotNeeded(board, pathInCard));

		return isAcceptedErrorPath;
	}

	private isAttachmentLinkPath(pathInCard: unknown[]): boolean {
		const [attachments, attachmentIndex, field] = pathInCard;
		const isAttachmentLinkPath =
			pathInCard.length === 3 &&
			attachments === 'attachments' &&
			typeof attachmentIndex === 'number' &&
			field === ATTACHMENT_LINK_FIELD;

		return isAttachmentLinkPath;
	}

	private getErrorCodes(answer: JsonObject): string[] {
		const errors: unknown[] = Array.isArray(answer.errors) ? answer.errors : [];
		const errorCodes = errors.map((error) =>
			isJsonObject(error) && isJsonObject(error.extensions) && typeof error.extensions.code === 'string'
				? error.extensions.code
				: ''
		);

		return errorCodes;
	}

	private async postGraphql(
		link: TaskcardsLink,
		payload: JsonObject,
		visitorId: string | undefined,
		signal: AbortSignal
	): Promise<string> {
		const { status, body } = await this.post(`${link.baseUrl}/graphql`, payload, visitorId, signal);

		if (status !== STATUS_OK) {
			throw this.notReadable();
		}

		return body;
	}

	private async post(
		url: string,
		payload: JsonObject,
		visitorId: string | undefined,
		signal: AbortSignal
	): Promise<{ status: number; body: string }> {
		signal.throwIfAborted();
		const headers = visitorId === undefined ? JSON_HEADERS : { ...JSON_HEADERS, [VISITOR_HEADER]: visitorId };

		const response = await this.httpClient.request({
			method: 'POST',
			url,
			headers,
			body: JSON.stringify(payload),
			sourceType: this.type,
			signal,
		});

		return response;
	}

	private parseJson(body: string): JsonObject {
		let value: unknown;
		try {
			value = JSON.parse(body);
		} catch {
			throw this.temporaryError('answer is not JSON');
		}

		if (!isJsonObject(value)) {
			throw this.temporaryError('answer is no JSON object');
		}

		return value;
	}

	private notSupportedBoardType(): BoardImportJobRejectedError {
		const error = new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_BOARD_TYPE_NOT_SUPPORTED);

		return error;
	}

	private notReadable(): BoardImportJobRejectedError {
		const error = new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_NOT_READABLE);

		return error;
	}

	// The error has no details of the answer, because the answer of the source can contain contents of the board.
	private temporaryError(detail: string): BoardImportSourceTemporaryError {
		const error = new BoardImportSourceTemporaryError(detail);

		return error;
	}
}
