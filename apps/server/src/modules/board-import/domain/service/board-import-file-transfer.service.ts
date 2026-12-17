import { JwtPayloadVo } from '@infra/auth-guard';
import { FileRecordParentType, FilesStorageClientAdapter, StorageLocation } from '@infra/common-cartridge-clients';
import { Logger } from '@infra/logger';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { type EntityId } from '@shared/domain/types';
import { isAxiosError } from 'axios';
import { pipeline, type Readable, Transform } from 'node:stream';
import {
	BOARD_IMPORT_CONFIG_TOKEN,
	BOARD_IMPORT_FILE_CONFIG_TOKEN,
	BoardImportConfig,
	BoardImportFileConfig,
} from '../../board-import.config';
import { MILLISECONDS_PER_MINUTE } from '../../board-import.constants';
import { type BoardImportJob } from '../do';
import {
	BoardImportJobRejectedError,
	BoardImportSourceFileTooLargeError,
	BoardImportSourceTemporaryError,
} from '../error';
import { toLoggableErrorCode } from './board-import-error-data';
import {
	BoardImportFileTransferFailure,
	type BoardImportFileTransferResult,
	BoardImportJobLogReason,
	type PlannedFileElement,
} from '../type';
import { BoardImportH5pTitleReader } from './board-import-h5p-title-reader';
import { BoardImportSourceHttpClientService } from './board-import-source-http-client.service';
import { type BoardImportUserSession } from './board-import-user-session';

// The source does not give the file, and a new attempt cannot change that.
const FILE_NOT_AVAILABLE_REASONS = new Set<BoardImportJobLogReason>([
	BoardImportJobLogReason.SOURCE_FILE_NOT_READABLE,
	BoardImportJobLogReason.SOURCE_LINK_REJECTED,
	BoardImportJobLogReason.SOURCE_TOO_MANY_REDIRECTS,
]);

// Sends a file of the source to the file storage as a file of a board element, or a text of the source to a writer.
// See ADR 0019, ADR 0022 and ADR 0023.
@Injectable()
export class BoardImportFileTransferService {
	constructor(
		private readonly httpClient: BoardImportSourceHttpClientService,
		private readonly filesStorageClient: FilesStorageClientAdapter,
		@Inject(BOARD_IMPORT_CONFIG_TOKEN) private readonly config: BoardImportConfig,
		@Inject(BOARD_IMPORT_FILE_CONFIG_TOKEN) private readonly fileConfig: BoardImportFileConfig,
		private readonly logger: Logger
	) {}

	// Resolves without a failure when the element has the file, and with the failure when the import must continue
	// without the file. Rejects with BoardImportJobRejectedError when a new attempt cannot help, and with another
	// error when it can.
	public async transfer(
		job: BoardImportJob,
		elementId: EntityId,
		file: PlannedFileElement,
		session: BoardImportUserSession
	): Promise<BoardImportFileTransferResult> {
		if (file.sizeInBytes !== undefined && file.sizeInBytes > this.fileConfig.maxSizeInBytes) {
			return { failure: BoardImportFileTransferFailure.TOO_LARGE };
		}

		// A stream can be read only one time, so each call loads the file from the source again.
		const result = await this.runWithTimeLimit(job, session, (signal) =>
			session.call((token) => this.loadAndUpload(token, elementId, file, job.source.type, signal))
		);

		return result;
	}

	// Loads an HTML page from a file host of the source and gives its text to write. The time of the job for files and
	// the failure rules of a file apply, but the page has the size limit of a source response. An error of write
	// counts as an error of the transfer. Resolves and rejects in the same way as transfer.
	public async transferText(
		job: BoardImportJob,
		textUrl: string,
		session: BoardImportUserSession,
		write: (html: string) => Promise<void>
	): Promise<BoardImportFileTransferFailure | undefined> {
		const result = await this.runWithTimeLimit(job, session, async (signal) => {
			const html = await this.requestText(textUrl, job.source.type, signal);
			await write(html);

			return undefined;
		});

		return result.failure;
	}

	private async runWithTimeLimit(
		job: BoardImportJob,
		session: BoardImportUserSession,
		run: (signal: AbortSignal) => Promise<string | undefined>
	): Promise<BoardImportFileTransferResult> {
		const timeLimitInMs = this.getTimeLimitInMs(job);
		if (timeLimitInMs <= 0) {
			return { failure: BoardImportFileTransferFailure.TIME_LIMIT };
		}

		const timeLimit = new AbortController();
		const timer = setTimeout(() => timeLimit.abort(), timeLimitInMs);
		const signal = AbortSignal.any([session.signal, timeLimit.signal]);

		try {
			const title = await run(signal);

			return { title };
		} catch (error) {
			// An error after the job ended must end the attempt.
			const failure = session.signal.aborted
				? undefined
				: this.findTransferFailure(error, job, timeLimit.signal.aborted);
			if (failure === undefined) {
				throw error;
			}

			return { failure };
		} finally {
			clearTimeout(timer);
		}
	}

	// Transfers the file only if the element does not have it from an attempt before. Resolves and rejects in the
	// same way as transfer.
	// An upload that stopped can leave a file without content behind. While it exists, the file storage gives a new
	// file with the same name another name.
	public async transferIfMissing(
		job: BoardImportJob,
		elementId: EntityId,
		file: PlannedFileElement,
		session: BoardImportUserSession
	): Promise<BoardImportFileTransferResult> {
		const records = await session.call((token) =>
			this.filesStorageClient.list(
				token,
				JwtPayloadVo.fromJwtToken(token).schoolId,
				StorageLocation.SCHOOL,
				elementId,
				FileRecordParentType.BOARDNODES
			)
		);
		const hasFile = records.some((record) => record.isUploading !== true);
		if (hasFile) {
			return {};
		}

		for (const record of records) {
			await session.call((token) => this.deleteFileIfExists(token, record.id));
		}

		const result = await this.transfer(job, elementId, file, session);

		return result;
	}

	// One file has a time limit of its own, and all files of a job share a time that counts from the first start of
	// the job. The rest of the maximum duration of the job is for the other content of the board.
	private getTimeLimitInMs(job: BoardImportJob): number {
		const now = new Date();
		const jobFileTransferTimeInMs = this.config.jobFileTransferTimeInMinutes * MILLISECONDS_PER_MINUTE;
		const remainingTimeInMs = job.getDeadline(jobFileTransferTimeInMs, now).getTime() - now.getTime();
		const maxTransferDurationInMs = this.fileConfig.maxTransferDurationInMinutes * MILLISECONDS_PER_MINUTE;
		const timeLimitInMs = Math.min(remainingTimeInMs, maxTransferDurationInMs);

		return timeLimitInMs;
	}

	// Gives undefined for an error that must end the attempt.
	private findTransferFailure(
		error: unknown,
		job: BoardImportJob,
		isTimeLimitReached: boolean
	): BoardImportFileTransferFailure | undefined {
		if (isTimeLimitReached) {
			return BoardImportFileTransferFailure.TIME_LIMIT;
		}
		const isTooLarge =
			error instanceof BoardImportSourceFileTooLargeError ||
			(error instanceof BoardImportJobRejectedError &&
				error.reason === BoardImportJobLogReason.SOURCE_RESPONSE_TOO_LARGE);
		if (isTooLarge) {
			return BoardImportFileTransferFailure.TOO_LARGE;
		}
		if (error instanceof BoardImportJobRejectedError) {
			if (!FILE_NOT_AVAILABLE_REASONS.has(error.reason)) {
				return undefined;
			}
			// A rejected link can also come from a wrong list of file hosts.
			this.logger.warning('Board import file not available in the source', { jobId: job.id, reason: error.reason });
			const sourceFailure = BoardImportFileTransferFailure.NOT_AVAILABLE;

			return sourceFailure;
		}
		if (this.isRefusedForGood(error)) {
			return BoardImportFileTransferFailure.REFUSED;
		}

		// No later attempt can transfer the file. A 401 is not a failure of the file, see ADR 0011.
		const isUnauthorized = isAxiosError(error) && error.response?.status === HttpStatus.UNAUTHORIZED;
		const isLastAttempt = !job.hasAttemptsLeft(this.config.jobMaxAttempts);
		if (!isLastAttempt || isUnauthorized) {
			return undefined;
		}

		// The message of the error is not logged, because it can contain the URL of the file.
		this.logger.warning('Board import file transfer failed in the last attempt', {
			jobId: job.id,
			errorName: error instanceof Error || isAxiosError(error) ? error.name : typeof error,
			status: isAxiosError(error) ? error.response?.status : undefined,
			code: isAxiosError(error) ? error.code : undefined,
		});
		const transferFailure = BoardImportFileTransferFailure.LAST_ATTEMPT;

		return transferFailure;
	}

	// The file storage can remove the record of a stopped upload itself, also between the list and this request.
	private async deleteFileIfExists(token: string, fileRecordId: EntityId): Promise<void> {
		try {
			await this.filesStorageClient.deleteFile(token, fileRecordId);
		} catch (error) {
			const isAlreadyDeleted = isAxiosError(error) && error.response?.status === HttpStatus.NOT_FOUND;
			if (!isAlreadyDeleted) {
				throw error;
			}
		}
	}

	// The user session handles 401 and 403. With 408 and 429, a new attempt can succeed.
	private isRefusedForGood(error: unknown): boolean {
		const status = isAxiosError(error) ? error.response?.status : undefined;
		const isRefusedForGood =
			status !== undefined &&
			status >= 400 &&
			status < 500 &&
			![
				HttpStatus.UNAUTHORIZED,
				HttpStatus.FORBIDDEN,
				HttpStatus.REQUEST_TIMEOUT,
				HttpStatus.TOO_MANY_REQUESTS,
			].includes(status);

		return isRefusedForGood;
	}

	private async requestText(url: string, sourceType: string, signal: AbortSignal): Promise<string> {
		const page = await this.httpClient.requestFilePage({
			url,
			sourceType,
			signal,
			maxSizeInBytes: this.fileConfig.maxSizeInBytes,
		});
		if (page.body === undefined) {
			throw new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_FILE_NOT_READABLE);
		}

		return page.body;
	}

	// Resolves with the title that the content of an H5P file names.
	private async loadAndUpload(
		token: string,
		elementId: EntityId,
		file: PlannedFileElement,
		sourceType: string,
		signal: AbortSignal
	): Promise<string | undefined> {
		const { url, name, mimeType } = file;
		const { maxSizeInBytes } = this.fileConfig;
		const data = await this.httpClient.requestFile({ url, sourceType, signal, maxSizeInBytes });
		// An error of a stream that has no listener ends the process.
		data.on('error', () => undefined);
		const titleReader = file.isH5p === true ? new BoardImportH5pTitleReader() : undefined;
		const upload = titleReader === undefined ? data : this.readOnTheWay(data, titleReader);

		try {
			await this.filesStorageClient.uploadStream(
				token,
				JwtPayloadVo.fromJwtToken(token).schoolId,
				StorageLocation.SCHOOL,
				elementId,
				FileRecordParentType.BOARDNODES,
				{ data: upload, name, mimeType },
				signal
			);
		} catch (error) {
			const streamError = data.errored;
			// When the file storage answered before it read the whole file, only an error of the stream ends the upload
			// request.
			data.destroy(new Error('Upload of the file ended'));
			if (streamError instanceof BoardImportSourceFileTooLargeError) {
				throw streamError;
			}
			if (streamError !== null) {
				throw this.toStreamError(streamError);
			}
			throw error;
		} finally {
			data.destroy();
		}

		const title = titleReader?.title;

		return title;
	}

	// The error of the stream is not passed on, because it can contain the URL of the file.
	private toStreamError(streamError: Error): BoardImportSourceTemporaryError {
		if (streamError instanceof BoardImportSourceTemporaryError) {
			return streamError;
		}
		const code = toLoggableErrorCode('code' in streamError ? streamError.code : undefined);
		const detail = code === undefined ? 'file stream failed' : `file stream failed with ${code}`;
		const temporaryError = new BoardImportSourceTemporaryError(detail);

		return temporaryError;
	}

	// Gives a stream with the same data. The reader sees each part of the data before the file storage gets it, so
	// the worker keeps no copy of the file. See ADR 0026.
	private readOnTheWay(data: Readable, titleReader: BoardImportH5pTitleReader): Readable {
		const upload = new Transform({
			transform(chunk: Buffer, _encoding, callback): void {
				titleReader.push(chunk);
				callback(null, chunk);
			},
		});
		upload.on('error', () => undefined);
		// The pipeline ends the upload stream with the error of the source, and with the source.
		pipeline(data, upload, () => undefined);

		return upload;
	}
}
