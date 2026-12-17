import { Logger } from '@infra/logger';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { type EntityId } from '@shared/domain/types';
import { isAxiosError } from 'axios';
import { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import {
	BOARD_IMPORT_CONFIG_TOKEN,
	BOARD_IMPORT_H5P_CONFIG_TOKEN,
	BoardImportConfig,
	BoardImportH5pConfig,
} from '../../board-import.config';
import { type BoardImportJob } from '../do';
import { type PlannedFileElement } from '../type';
import { getRemainingFileTimeInMs } from './board-import-file-time';
import { BoardImportH5pClientService } from './board-import-h5p-client.service';
import {
	type BoardImportSourceFile,
	BoardImportSourceHttpClientService,
} from './board-import-source-http-client.service';
import { type BoardImportUserSession } from './board-import-user-session';

const MILLISECONDS_PER_SECOND = 1000;

// Sends an H5P file of the source to the H5P service, which saves it as the content of an H5P element. See ADR 0029.
@Injectable()
export class BoardImportH5pImportService {
	// After one timeout the H5P service is not tried again in the same attempt, so that the time for the files of the
	// job stays for the transfer of the other files.
	private readonly sessionsWithTimeout = new WeakSet<BoardImportUserSession>();

	constructor(
		private readonly httpClient: BoardImportSourceHttpClientService,
		private readonly h5pClient: BoardImportH5pClientService,
		@Inject(BOARD_IMPORT_CONFIG_TOKEN) private readonly config: BoardImportConfig,
		@Inject(BOARD_IMPORT_H5P_CONFIG_TOKEN) private readonly h5pConfig: BoardImportH5pConfig,
		private readonly logger: Logger
	) {}

	// Gives false when an import cannot succeed, so that the caller needs no H5P element.
	public canImport(job: BoardImportJob, file: PlannedFileElement, session: BoardImportUserSession): boolean {
		const isTooLarge = file.sizeInBytes !== undefined && file.sizeInBytes > this.h5pConfig.maxSizeInBytes;
		const canImport =
			this.h5pConfig.featureColumnBoardH5pEnabled &&
			!isTooLarge &&
			!this.sessionsWithTimeout.has(session) &&
			this.getTimeLimitInMs(job) > 0;

		return canImport;
	}

	// Resolves with the ID of the content that the H5P element must get. Resolves without it when the H5P file must
	// stay a file, whatever the cause is. Rejects only with an error that must end the attempt.
	public async import(
		job: BoardImportJob,
		elementId: EntityId,
		file: PlannedFileElement,
		session: BoardImportUserSession
	): Promise<EntityId | undefined> {
		if (!this.canImport(job, file, session)) {
			return undefined;
		}

		const timeLimit = new AbortController();
		const timer = setTimeout(() => timeLimit.abort(), this.getTimeLimitInMs(job));
		const signal = AbortSignal.any([session.signal, timeLimit.signal]);

		try {
			// A stream can be read only one time, so each call loads the file from the source again.
			const contentId = await session.call((token) =>
				this.uploadAndSave(token, job.source.type, elementId, file, signal)
			);

			return contentId;
		} catch (error) {
			// A 401 is not a failure of the file, see ADR 0011.
			const isUnauthorized = isAxiosError(error) && error.response?.status === HttpStatus.UNAUTHORIZED;
			if (session.signal.aborted || isUnauthorized) {
				throw error;
			}
			if (timeLimit.signal.aborted) {
				this.sessionsWithTimeout.add(session);
			}
			// The message of the error is not logged, because it can contain the URL of the file.
			this.logger.info('Board import H5P file not imported through the H5P service', {
				jobId: job.id,
				isTimeLimitReached: timeLimit.signal.aborted,
				errorName: error instanceof Error ? error.name : typeof error,
				status: isAxiosError(error) ? error.response?.status : undefined,
				code: isAxiosError(error) ? error.code : undefined,
			});

			return undefined;
		} finally {
			clearTimeout(timer);
		}
	}

	// The time counts against the time for the files of the job, see ADR 0022.
	private getTimeLimitInMs(job: BoardImportJob): number {
		const remainingTimeInMs = getRemainingFileTimeInMs(job, this.config);
		const maxDurationInMs = this.h5pConfig.maxDurationInSeconds * MILLISECONDS_PER_SECOND;
		const timeLimitInMs = Math.min(remainingTimeInMs, maxDurationInMs);

		return timeLimitInMs;
	}

	private async uploadAndSave(
		token: string,
		sourceType: string,
		elementId: EntityId,
		file: PlannedFileElement,
		signal: AbortSignal
	): Promise<EntityId> {
		const { maxSizeInBytes } = this.h5pConfig;
		const sourceFile = await this.httpClient.requestFileWithSize({ url: file.url, sourceType, signal, maxSizeInBytes });
		const { data } = sourceFile;
		// An error of a stream that has no listener ends the process.
		data.on('error', () => undefined);

		try {
			const upload = await this.withSize(sourceFile);
			const h5pPackage = await this.h5pClient.uploadPackage(token, upload.data, upload.sizeInBytes, signal);
			const contentId = await this.h5pClient.createContent(token, elementId, h5pPackage, signal);

			return contentId;
		} finally {
			data.destroy();
		}
	}

	// The upload needs the size of the file. When the source names no size, the file is read into memory. The size
	// limit of an H5P file also limits this memory.
	private async withSize(file: BoardImportSourceFile): Promise<{ data: Readable; sizeInBytes: number }> {
		if (file.sizeInBytes !== undefined) {
			const fileWithSize = { data: file.data, sizeInBytes: file.sizeInBytes };

			return fileWithSize;
		}

		const content = await buffer(file.data);
		const fileInMemory = { data: Readable.from([content]), sizeInBytes: content.length };

		return fileInMemory;
	}
}
