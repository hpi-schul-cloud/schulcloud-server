import { HttpService } from '@nestjs/axios';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { type AxiosResponse, isAxiosError } from 'axios';
import { addAbortSignal, pipeline, type Readable, Transform } from 'node:stream';
import { RequestFilteringHttpsAgent } from 'request-filtering-agent';
import { BOARD_IMPORT_SOURCE_REQUEST_CONFIG_TOKEN, BoardImportSourceRequestConfig } from '../../board-import.config';
import { BoardImportJobRejectedError } from '../error';
import { BoardImportJobLogReason } from '../type';
import { BoardImportSourceService } from './board-import-source.service';

type Method = 'GET' | 'POST';

export interface BoardImportSourceRequest {
	method: Method;
	url: string;
	headers?: Record<string, string>;
	body?: string;
	sourceType: string;
	signal: AbortSignal;
}

export interface BoardImportSourceResponse {
	status: number;
	body: string;
}

export interface BoardImportSourceFileRequest {
	url: string;
	sourceType: string;
	signal: AbortSignal;
}

interface Hop {
	method: Method;
	url: URL;
	headers: Record<string, string>;
	body?: string;
}

const MILLISECONDS_PER_SECOND = 1000;
const CONTENT_TYPE_HEADER = 'content-type';
const REDIRECT_STATUSES = new Set<number>([
	HttpStatus.MOVED_PERMANENTLY,
	HttpStatus.FOUND,
	HttpStatus.SEE_OTHER,
	HttpStatus.TEMPORARY_REDIRECT,
	HttpStatus.PERMANENT_REDIRECT,
]);
const METHOD_KEEPING_REDIRECT_STATUSES = new Set<number>([
	HttpStatus.TEMPORARY_REDIRECT,
	HttpStatus.PERMANENT_REDIRECT,
]);
const TEMPORARY_ERROR_STATUSES = new Set<number>([HttpStatus.REQUEST_TIMEOUT, HttpStatus.TOO_MANY_REQUESTS]);
const FIRST_SERVER_ERROR_STATUS: number = HttpStatus.INTERNAL_SERVER_ERROR;
const STATUS_OK: number = HttpStatus.OK;
// The texts of the errors of axios and of the filtering agent. Both give no error code for these cases.
const RESPONSE_TOO_LARGE_MESSAGE_PART = 'maxContentLength';
const ADDRESS_NOT_ALLOWED_MESSAGE_PART = 'is not allowed';

// The only way for a request to a source. See ADR 0013.
@Injectable()
export class BoardImportSourceHttpClientService {
	private readonly httpsAgent = new RequestFilteringHttpsAgent();

	constructor(
		private readonly httpService: HttpService,
		private readonly boardImportSourceService: BoardImportSourceService,
		@Inject(BOARD_IMPORT_SOURCE_REQUEST_CONFIG_TOKEN) private readonly config: BoardImportSourceRequestConfig
	) {}

	// Resolves with the last answer. Rejects with BoardImportJobRejectedError when a new attempt cannot help,
	// and with another error when a new attempt can help.
	public async request(request: BoardImportSourceRequest): Promise<BoardImportSourceResponse> {
		let hop: Hop = {
			method: request.method,
			url: this.parseUrl(request.url),
			headers: request.headers ?? {},
			body: request.body,
		};

		for (let redirects = 0; ; redirects += 1) {
			request.signal.throwIfAborted();
			if (!this.boardImportSourceService.isLinkOfSource(hop.url.href, request.sourceType)) {
				throw new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_LINK_REJECTED);
			}

			const response = await this.send(hop, request.signal);
			if (this.isTemporaryError(response.status)) {
				throw this.temporaryError();
			}
			const location = this.getRedirectLocation(response);

			if (location === undefined) {
				const result = { status: response.status, body: response.data };

				return result;
			}
			if (redirects >= this.config.maxRedirects) {
				throw new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_TOO_MANY_REDIRECTS);
			}
			hop = this.getRedirectHop(hop, response.status, location);
		}
	}

	// Resolves with the content of a file as a stream. See ADR 0019. The request has no headers and no body of the
	// caller. The caller must read the stream to its end or destroy it. An error of the stream can contain the URL.
	// Rejects in the same way as request.
	public async requestFile(request: BoardImportSourceFileRequest): Promise<Readable> {
		let url = this.parseUrl(request.url);

		for (let redirects = 0; ; redirects += 1) {
			request.signal.throwIfAborted();
			if (!this.boardImportSourceService.isFileLinkOfSource(url.href, request.sourceType)) {
				throw new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_LINK_REJECTED);
			}

			const response = await this.sendFileRequest(url, request.signal);
			if (response.status === STATUS_OK) {
				const file = this.endWhenIdle(response.data, request.signal);

				return file;
			}

			response.data.destroy();
			if (this.isTemporaryError(response.status)) {
				throw this.temporaryError();
			}
			const location = this.getRedirectLocation(response);
			if (location === undefined) {
				throw new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_FILE_NOT_READABLE);
			}
			if (redirects >= this.config.maxRedirects) {
				throw new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_TOO_MANY_REDIRECTS);
			}
			url = this.parseUrl(location, url);
		}
	}

	private async sendFileRequest(url: URL, signal: AbortSignal): Promise<AxiosResponse<Readable>> {
		const timeoutInMs = this.config.requestTimeoutInSeconds * MILLISECONDS_PER_SECOND;
		// This time limit is only for the start of the answer. A file has no time limit and no size limit of its own.
		const startTimeLimit = new AbortController();
		const timer = setTimeout(() => startTimeLimit.abort(), timeoutInMs);

		try {
			const response = await this.httpService.axiosRef.request<Readable>({
				method: 'GET',
				url: url.href,
				httpsAgent: this.httpsAgent,
				maxRedirects: 0,
				proxy: false,
				responseType: 'stream',
				validateStatus: () => true,
				timeout: timeoutInMs,
				signal: AbortSignal.any([signal, startTimeLimit.signal]),
			});

			return response;
		} catch (error) {
			if (this.hasMessagePart(error, ADDRESS_NOT_ALLOWED_MESSAGE_PART)) {
				throw new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_LINK_REJECTED);
			}
			throw this.temporaryError();
		} finally {
			clearTimeout(timer);
		}
	}

	// Ends the stream with an error when no data goes through it for the time of the request timeout, or when the
	// signal aborts. Data also stops when the reader of the stream stops.
	private endWhenIdle(source: Readable, signal: AbortSignal): Readable {
		const timeoutInMs = this.config.requestTimeoutInSeconds * MILLISECONDS_PER_SECOND;
		const file = new Transform({
			transform(chunk, _encoding, callback): void {
				timer.refresh();
				callback(null, chunk);
			},
		});
		const timer = setTimeout(() => file.destroy(this.temporaryError()), timeoutInMs);
		addAbortSignal(signal, file);
		// The pipeline destroys the source when the file stream ends with an error, and the other way round.
		pipeline(source, file, () => clearTimeout(timer));

		return file;
	}

	private async send(hop: Hop, signal: AbortSignal): Promise<AxiosResponse<string>> {
		const timeoutInMs = this.config.requestTimeoutInSeconds * MILLISECONDS_PER_SECOND;
		// The timeout of axios ends only a request that gets no data. This signal also ends an answer that never ends.
		const signalWithTimeLimit = AbortSignal.any([signal, AbortSignal.timeout(timeoutInMs)]);

		try {
			const response = await this.httpService.axiosRef.request<string>({
				method: hop.method,
				url: hop.url.href,
				headers: hop.headers,
				data: hop.body,
				httpsAgent: this.httpsAgent,
				// A redirect or a proxy would send the request to a host that the check did not see.
				maxRedirects: 0,
				proxy: false,
				responseType: 'text',
				transformResponse: [(data: string): string => data],
				validateStatus: () => true,
				timeout: timeoutInMs,
				maxContentLength: this.config.maxResponseSizeInBytes,
				signal: signalWithTimeLimit,
			});

			return response;
		} catch (error) {
			if (this.hasMessagePart(error, ADDRESS_NOT_ALLOWED_MESSAGE_PART)) {
				throw new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_LINK_REJECTED);
			}
			if (this.hasMessagePart(error, RESPONSE_TOO_LARGE_MESSAGE_PART)) {
				throw new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_RESPONSE_TOO_LARGE);
			}
			throw this.temporaryError();
		}
	}

	private hasMessagePart(error: unknown, messagePart: string): boolean {
		const hasMessagePart = isAxiosError(error) && error.message.includes(messagePart);

		return hasMessagePart;
	}

	private isTemporaryError(status: number): boolean {
		const isTemporaryError = TEMPORARY_ERROR_STATUSES.has(status) || status >= FIRST_SERVER_ERROR_STATUS;

		return isTemporaryError;
	}

	// The axios error is not passed on, because it contains the URL and the headers of the request.
	private temporaryError(): Error {
		const error = new Error('Request to the source failed');

		return error;
	}

	private getRedirectLocation(response: AxiosResponse<unknown>): string | undefined {
		if (!REDIRECT_STATUSES.has(response.status)) {
			return undefined;
		}

		const { location } = response.headers;
		const redirectLocation = typeof location === 'string' && location !== '' ? location : undefined;

		return redirectLocation;
	}

	private getRedirectHop(hop: Hop, status: number, location: string): Hop {
		const url = this.parseUrl(location, hop.url);
		const keepsMethod = METHOD_KEEPING_REDIRECT_STATUSES.has(status);
		const headers = this.getRedirectHeaders(hop, url, keepsMethod);
		const redirectHop: Hop = {
			method: keepsMethod ? hop.method : 'GET',
			url,
			headers,
			body: keepsMethod ? hop.body : undefined,
		};

		return redirectHop;
	}

	// A header of the caller can be a secret for one host, for example the visitor token.
	private getRedirectHeaders(hop: Hop, url: URL, keepsBody: boolean): Record<string, string> {
		if (url.host === hop.url.host) {
			return hop.headers;
		}

		const contentTypeHeaders = Object.entries(hop.headers).filter(
			([name]) => keepsBody && name.toLowerCase() === CONTENT_TYPE_HEADER
		);
		const headers = Object.fromEntries(contentTypeHeaders);

		return headers;
	}

	private parseUrl(url: string, base?: URL): URL {
		if (!URL.canParse(url, base)) {
			throw new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_LINK_REJECTED);
		}

		const parsedUrl = new URL(url, base);

		return parsedUrl;
	}
}
