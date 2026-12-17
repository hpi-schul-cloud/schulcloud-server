import { HttpService } from '@nestjs/axios';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { type AxiosRequestConfig, type AxiosResponse, isAxiosError } from 'axios';
import { addAbortSignal, pipeline, type Readable, Transform } from 'node:stream';
import { RequestFilteringHttpsAgent } from 'request-filtering-agent';
import { BOARD_IMPORT_SOURCE_REQUEST_CONFIG_TOKEN, BoardImportSourceRequestConfig } from '../../board-import.config';
import { MILLISECONDS_PER_SECOND } from '../../board-import.constants';
import {
	BoardImportJobRejectedError,
	BoardImportSourceFileTooLargeError,
	BoardImportSourceTemporaryError,
} from '../error';
import { BoardImportJobLogReason } from '../type';
import { toLoggableErrorCode } from './board-import-error-data';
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
	// The URL that gave the answer. After a redirect, it is not the URL of the request.
	url: string;
}

export interface BoardImportSourceFileRequest {
	url: string;
	sourceType: string;
	signal: AbortSignal;
	maxSizeInBytes: number;
}

export interface BoardImportSourceFile {
	data: Readable;
	// The size that the source names. Not set when the source names no size.
	sizeInBytes?: number;
}

export interface BoardImportSourceFilePageRequest {
	url: string;
	sourceType: string;
	// The limit of the request config applies also when this value is higher.
	maxSizeInBytes: number;
	signal: AbortSignal;
}

export interface BoardImportSourceFilePageResponse {
	status: number;
	// The URL of the last hop. A relative address in the page is relative to this URL.
	url: string;
	// Not set when the answer is not an HTML page with the status 200.
	body?: string;
}

interface Hop {
	method: Method;
	url: URL;
	headers: Record<string, string>;
	body?: string;
}

const CONTENT_TYPE_HEADER = 'content-type';
const CONTENT_LENGTH_HEADER = 'content-length';
const RETRY_AFTER_HEADER = 'retry-after';
const HTTP_DATE_SUFFIX = ' GMT';
const HTML_CONTENT_TYPE = 'text/html';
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

	// The earliest time of the next request of this process to the hosts of each host entry of a source, in
	// milliseconds. All subdomains of a wildcard entry share one time. See ADR 0024.
	private readonly nextRequestTimes = new Map<string, number>();

	// The end of the queue of the requests of this process that wait for each host entry.
	private readonly hostQueueEnds = new Map<string, Promise<void>>();

	constructor(
		private readonly httpService: HttpService,
		private readonly boardImportSourceService: BoardImportSourceService,
		@Inject(BOARD_IMPORT_SOURCE_REQUEST_CONFIG_TOKEN) private readonly config: BoardImportSourceRequestConfig
	) {}

	// Resolves with the last answer. Rejects with BoardImportJobRejectedError when a new attempt cannot help,
	// and with another error when a new attempt can help.
	public async request(request: BoardImportSourceRequest): Promise<BoardImportSourceResponse> {
		const firstHop: Hop = {
			method: request.method,
			url: this.parseUrl(request.url),
			headers: request.headers ?? {},
			body: request.body,
		};
		const findHostEntry = (url: string): string | undefined =>
			this.boardImportSourceService.findHostEntry(url, request.sourceType, 'boardHosts');

		const { response, url } = await this.followRedirects(firstHop, request.signal, findHostEntry, (hop) =>
			this.send(hop, request.signal)
		);
		const result = { status: response.status, body: response.data, url: url.href };

		return result;
	}

	// Resolves with the content of a file as a stream. See ADR 0019 and ADR 0022. The request has no headers and no
	// body of the caller. The caller must read the stream to its end or destroy it. An error of the stream can contain
	// the URL.
	// Rejects in the same way as request, and also with SOURCE_FILE_NOT_READABLE when the final status is not 200.
	// A file above the size limit rejects with BoardImportSourceFileTooLargeError, or ends the stream with that error
	// when the source does not name the size.
	public async requestFile(request: BoardImportSourceFileRequest): Promise<Readable> {
		const response = await this.openFile(request);
		const file = this.limitFile(response.data, request.signal, request.maxSizeInBytes);

		return file;
	}

	// Like requestFile, and also resolves with the size that the source names. The stream then ends with an error when
	// its size is different, for example because the source compressed the file.
	public async requestFileWithSize(request: BoardImportSourceFileRequest): Promise<BoardImportSourceFile> {
		const response = await this.openFile(request);
		const contentLength = this.getContentLength(response);
		const sizeInBytes = contentLength > 0 ? contentLength : undefined;
		const data = this.limitFile(response.data, request.signal, request.maxSizeInBytes, sizeInBytes);
		const file = { data, sizeInBytes };

		return file;
	}

	private async openFile(request: BoardImportSourceFileRequest): Promise<AxiosResponse<Readable>> {
		const firstHop: Hop = { method: 'GET', url: this.parseUrl(request.url), headers: {} };
		const findHostEntry = (url: string): string | undefined =>
			this.boardImportSourceService.findHostEntry(url, request.sourceType, 'fileHosts');

		const { response } = await this.followRedirects(firstHop, request.signal, findHostEntry, (hop) =>
			this.sendFileRequest(hop, request.signal)
		);
		if (response.status !== STATUS_OK) {
			this.discard(response);
			throw new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_FILE_NOT_READABLE);
		}
		if (this.getContentLength(response) > request.maxSizeInBytes) {
			this.discard(response);
			throw new BoardImportSourceFileTooLargeError();
		}

		return response;
	}

	// Resolves with the answer of a file host to the link of a file, for a source where such a link can give a page
	// in place of the file. The body is read only when it is an HTML page with the status 200. The request has no
	// headers and no body of the caller. Rejects in the same way as request.
	public async requestFilePage(request: BoardImportSourceFilePageRequest): Promise<BoardImportSourceFilePageResponse> {
		const firstHop: Hop = { method: 'GET', url: this.parseUrl(request.url), headers: {} };
		const findHostEntry = (url: string): string | undefined =>
			this.boardImportSourceService.findHostEntry(url, request.sourceType, 'fileHosts');

		const { response, url: lastUrl } = await this.followRedirects(firstHop, request.signal, findHostEntry, (hop) =>
			this.sendFileRequest(hop, request.signal)
		);
		const { status } = response;
		const url = lastUrl.href;
		if (status !== STATUS_OK || !this.isHtml(response)) {
			this.discard(response);
			const resultWithoutBody = { status, url };

			return resultWithoutBody;
		}

		const maxSizeInBytes = Math.min(request.maxSizeInBytes, this.config.maxResponseSizeInBytes);
		// Unlike a file, a page has a time limit for all of its data, so that a page that never ends stops.
		const signalWithTimeLimit = AbortSignal.any([request.signal, AbortSignal.timeout(this.requestTimeoutInMs)]);
		const body = await this.readText(
			this.limitFile(response.data, signalWithTimeLimit, Number.POSITIVE_INFINITY),
			maxSizeInBytes
		);
		const result = { status, url, body };

		return result;
	}

	private isHtml(response: AxiosResponse<unknown>): boolean {
		const contentType: unknown = response.headers[CONTENT_TYPE_HEADER];
		const isHtml = typeof contentType === 'string' && contentType.toLowerCase().startsWith(HTML_CONTENT_TYPE);

		return isHtml;
	}

	// The error of the stream is not passed on, because it can contain the URL.
	private async readText(stream: Readable, maxSizeInBytes: number): Promise<string> {
		const chunks: Buffer[] = [];
		let size = 0;

		try {
			// The stream has no encoding, so each chunk is a buffer.
			const buffers: AsyncIterable<Buffer> = stream;
			for await (const buffer of buffers) {
				size += buffer.length;
				if (size > maxSizeInBytes) {
					throw new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_RESPONSE_TOO_LARGE);
				}
				chunks.push(buffer);
			}
		} catch (error) {
			throw error instanceof BoardImportJobRejectedError ? error : this.temporaryError('page stream failed');
		}
		const text = Buffer.concat(chunks).toString('utf8');

		return text;
	}

	// Resolves with the first answer that is not a redirect. Each hop goes through the check of the URL.
	private async followRedirects<T extends string | Readable>(
		firstHop: Hop,
		signal: AbortSignal,
		findHostEntry: (url: string) => string | undefined,
		send: (hop: Hop) => Promise<AxiosResponse<T>>
	): Promise<{ response: AxiosResponse<T>; url: URL }> {
		let hop = firstHop;

		for (let redirects = 0; ; redirects += 1) {
			signal.throwIfAborted();
			const hostEntry = findHostEntry(hop.url.href);
			if (hostEntry === undefined) {
				throw new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_LINK_REJECTED);
			}

			const response = await this.sendWithRetries(hop, hostEntry, signal, send);
			const location = this.getRedirectLocation(response);
			if (location === undefined) {
				return { response, url: hop.url };
			}

			this.discard(response);
			if (redirects >= this.config.maxRedirects) {
				throw new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_TOO_MANY_REDIRECTS);
			}
			hop = this.getRedirectHop(hop, response.status, location);
		}
	}

	// Resolves with the first answer that has no status for a temporary error. Each request waits for the next free
	// time of its host entry. Rejects with an error that permits a new attempt of the job when the retries are used up, or
	// when the source names a wait time above the maximum retry delay.
	private async sendWithRetries<T extends string | Readable>(
		hop: Hop,
		hostEntry: string,
		signal: AbortSignal,
		send: (hop: Hop) => Promise<AxiosResponse<T>>
	): Promise<AxiosResponse<T>> {
		const { host } = hop.url;
		const maxRetryDelayInMs = this.config.maxRetryDelayInSeconds * MILLISECONDS_PER_SECOND;

		for (let retries = 0; ; retries += 1) {
			await this.waitForHost(hostEntry, host, signal);

			const response = await send(hop);
			if (!this.isTemporaryError(response.status)) {
				return response;
			}

			this.discard(response);
			const exponentialDelayInMs = Math.min(this.config.retryDelayInMilliseconds * 2 ** retries, maxRetryDelayInMs);
			const delayInMs = this.getRetryAfterInMs(response) ?? exponentialDelayInMs;
			// A longer wait time fails the request anyway. It must not block the other hosts of the entry for longer.
			this.delayHost(hostEntry, Math.min(delayInMs, maxRetryDelayInMs));
			if (retries >= this.config.maxRetries || delayInMs > maxRetryDelayInMs) {
				throw this.temporaryError('temporary status after all retries', response.status);
			}
		}
	}

	// Waits for the turn of the request in the queue of the host entry, then for the next free time of the entry.
	// A request takes a time only when it is sent. A request that aborts leaves the queue and takes no time, so that
	// the requests behind it are not delayed. The interval after the request is the interval of the host.
	private async waitForHost(hostEntry: string, host: string, signal: AbortSignal): Promise<void> {
		const previous = this.hostQueueEnds.get(hostEntry) ?? Promise.resolve();
		let leaveQueue = (): void => undefined;
		const ownTurn = new Promise<void>((resolve) => {
			leaveQueue = resolve;
		});
		const queueEnd = previous.then(() => ownTurn);
		this.hostQueueEnds.set(hostEntry, queueEnd);
		void queueEnd.finally(() => {
			if (this.hostQueueEnds.get(hostEntry) === queueEnd) {
				this.hostQueueEnds.delete(hostEntry);
			}
		});

		try {
			await this.waitForTurn(previous, signal);
			// A temporary error of another request can move the next free time during the wait.
			let delayInMs = this.getHostDelayInMs(hostEntry);
			while (delayInMs > 0) {
				await this.wait(delayInMs, signal);
				delayInMs = this.getHostDelayInMs(hostEntry);
			}
			this.nextRequestTimes.set(hostEntry, Date.now() + this.config.getMinIntervalInMilliseconds(host));
		} finally {
			leaveQueue();
		}
	}

	private getHostDelayInMs(hostEntry: string): number {
		const delayInMs = (this.nextRequestTimes.get(hostEntry) ?? 0) - Date.now();

		return delayInMs;
	}

	private async waitForTurn(previous: Promise<void>, signal: AbortSignal): Promise<void> {
		signal.throwIfAborted();
		let stop = (): void => undefined;
		const aborted = new Promise<void>((resolve) => {
			stop = resolve;
			signal.addEventListener('abort', stop);
		});

		try {
			await Promise.race([previous, aborted]);
		} finally {
			signal.removeEventListener('abort', stop);
		}
		signal.throwIfAborted();
	}

	// The wait time after a temporary error applies to the requests of this process to the host entry that do not wait
	// for a time yet, also when the attempt fails.
	private delayHost(hostEntry: string, delayInMs: number): void {
		const requestTime = Math.max(Date.now() + delayInMs, this.nextRequestTimes.get(hostEntry) ?? 0);

		this.nextRequestTimes.set(hostEntry, requestTime);
	}

	// The header has a number of seconds or a date.
	private getRetryAfterInMs(response: AxiosResponse<unknown>): number | undefined {
		const header: unknown = response.headers[RETRY_AFTER_HEADER];
		if (typeof header !== 'string') {
			return undefined;
		}
		if (/^\d+$/.test(header)) {
			const secondsInMs = Number(header) * MILLISECONDS_PER_SECOND;

			return secondsInMs;
		}

		// Date.parse also reads values like "1.5" as a date in the past, which would remove the delay.
		const date = header.endsWith(HTTP_DATE_SUFFIX) ? Date.parse(header) : Number.NaN;
		const retryAfterInMs = Number.isNaN(date) ? undefined : Math.max(date - Date.now(), 0);

		return retryAfterInMs;
	}

	// Uses the global timer and not the promise timer of Node.js, because the fake timers of the tests replace only
	// the global timer.
	private async wait(delayInMs: number, signal: AbortSignal): Promise<void> {
		// An aborted signal does not fire the abort event again.
		signal.throwIfAborted();
		await new Promise<void>((resolve) => {
			const stop = (): void => {
				clearTimeout(timer);
				signal.removeEventListener('abort', stop);
				resolve();
			};
			const timer = setTimeout(stop, delayInMs);
			signal.addEventListener('abort', stop);
		});
		signal.throwIfAborted();
	}

	// An answer that is a stream keeps its connection open until it is closed.
	private discard(response: AxiosResponse<string | Readable>): void {
		if (typeof response.data !== 'string') {
			response.data.destroy();
		}
	}

	private get requestTimeoutInMs(): number {
		const requestTimeoutInMs = this.config.requestTimeoutInSeconds * MILLISECONDS_PER_SECOND;

		return requestTimeoutInMs;
	}

	private buildRequestConfig(hop: Hop): AxiosRequestConfig {
		const requestConfig: AxiosRequestConfig = {
			method: hop.method,
			url: hop.url.href,
			headers: hop.headers,
			data: hop.body,
			httpsAgent: this.httpsAgent,
			// A redirect or a proxy would send the request to a host that the check did not see.
			maxRedirects: 0,
			proxy: false,
			validateStatus: () => true,
			timeout: this.requestTimeoutInMs,
		};

		return requestConfig;
	}

	// The axios error is not passed on, because it contains the URL and the headers of the request.
	private toRequestError(error: unknown): Error {
		if (this.hasMessagePart(error, ADDRESS_NOT_ALLOWED_MESSAGE_PART)) {
			return new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_LINK_REJECTED);
		}
		if (this.hasMessagePart(error, RESPONSE_TOO_LARGE_MESSAGE_PART)) {
			return new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_RESPONSE_TOO_LARGE);
		}

		const code = isAxiosError(error) ? toLoggableErrorCode(error.code) : undefined;
		const detail = code === undefined ? 'request failed' : `request failed with ${code}`;

		return this.temporaryError(detail);
	}

	private async send(hop: Hop, signal: AbortSignal): Promise<AxiosResponse<string>> {
		// The timeout of axios ends only a request that gets no data. This signal also ends an answer that never ends.
		const signalWithTimeLimit = AbortSignal.any([signal, AbortSignal.timeout(this.requestTimeoutInMs)]);

		try {
			const response = await this.httpService.axiosRef.request<string>({
				...this.buildRequestConfig(hop),
				responseType: 'text',
				transformResponse: [(data: string): string => data],
				maxContentLength: this.config.maxResponseSizeInBytes,
				signal: signalWithTimeLimit,
			});

			return response;
		} catch (error) {
			throw this.toRequestError(error);
		}
	}

	private async sendFileRequest(hop: Hop, signal: AbortSignal): Promise<AxiosResponse<Readable>> {
		// This time limit is only for the start of the answer. The caller limits the time of the whole file with the signal.
		const startTimeLimit = new AbortController();
		const timer = setTimeout(() => startTimeLimit.abort(), this.requestTimeoutInMs);

		try {
			const response = await this.httpService.axiosRef.request<Readable>({
				...this.buildRequestConfig(hop),
				responseType: 'stream',
				signal: AbortSignal.any([signal, startTimeLimit.signal]),
			});

			return response;
		} catch (error) {
			throw this.toRequestError(error);
		} finally {
			clearTimeout(timer);
		}
	}

	// Ends the stream with an error when no data goes through it for the time of the request timeout, when the
	// signal aborts, or when it has more data than the size limit. Data also stops when the reader of the stream stops.
	private limitFile(
		source: Readable,
		signal: AbortSignal,
		maxSizeInBytes: number,
		expectedSizeInBytes?: number
	): Readable {
		let sizeInBytes = 0;
		const sizeMismatch = (): Error => new Error('The size of the file differs from the size that the source names');
		const file = new Transform({
			transform(chunk: Buffer, _encoding, callback): void {
				timer.refresh();
				sizeInBytes += chunk.length;
				if (sizeInBytes > maxSizeInBytes) {
					callback(new BoardImportSourceFileTooLargeError());

					return;
				}
				if (expectedSizeInBytes !== undefined && sizeInBytes > expectedSizeInBytes) {
					callback(sizeMismatch());

					return;
				}
				callback(null, chunk);
			},
			flush(callback): void {
				const isMismatch = expectedSizeInBytes !== undefined && sizeInBytes !== expectedSizeInBytes;
				callback(isMismatch ? sizeMismatch() : null);
			},
		});
		const timer = setTimeout(
			() => file.destroy(this.temporaryError('no data within the request timeout')),
			this.requestTimeoutInMs
		);
		addAbortSignal(signal, file);
		// The pipeline destroys the source when the file stream ends with an error, and the other way round.
		pipeline(source, file, () => clearTimeout(timer));

		return file;
	}

	// Gives 0 when the source does not name the size.
	private getContentLength(response: AxiosResponse<unknown>): number {
		const header: unknown = response.headers[CONTENT_LENGTH_HEADER];
		const contentLength = typeof header === 'string' && /^\d+$/.test(header) ? Number(header) : 0;

		return contentLength;
	}

	private hasMessagePart(error: unknown, messagePart: string): boolean {
		const hasMessagePart = isAxiosError(error) && error.message.includes(messagePart);

		return hasMessagePart;
	}

	private isTemporaryError(status: number): boolean {
		const isTemporaryError = TEMPORARY_ERROR_STATUSES.has(status) || status >= FIRST_SERVER_ERROR_STATUS;

		return isTemporaryError;
	}

	private temporaryError(detail: string, status?: number): BoardImportSourceTemporaryError {
		const error = new BoardImportSourceTemporaryError(detail, status);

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
