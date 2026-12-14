import { Inject, Injectable } from '@nestjs/common';
import { Logger } from '@infra/logger';
import { BOARD_IMPORT_SOURCE_CHECK_CONFIG_TOKEN, BoardImportSourceCheckConfig } from '../../board-import.config';
import { BoardImportSourceCheckMetricsService } from '../../metrics/board-import-source-check-metrics.service';
import { BoardImportJobRejectedError } from '../error';
import {
	BoardImportJobLogReason,
	type BoardImportSource,
	type BoardImportSourceCheckResult,
	BoardImportSourceCheckStatus,
} from '../type';
import { BoardImportSourceReaderRegistryService } from './board-import-source-reader-registry.service';

const MILLISECONDS_PER_SECOND = 1000;

const TIME_LIMIT_REACHED = 'time-limit';
const CALLER_STOPPED = 'caller-stopped';

@Injectable()
export class BoardImportSourceCheckService {
	constructor(
		private readonly boardImportSourceReaderRegistryService: BoardImportSourceReaderRegistryService,
		private readonly metrics: BoardImportSourceCheckMetricsService,
		private readonly logger: Logger,
		@Inject(BOARD_IMPORT_SOURCE_CHECK_CONFIG_TOKEN) private readonly config: BoardImportSourceCheckConfig
	) {}

	// A check that the caller stops with the signal resolves with NOT_CHECKED and is not counted in the metrics.
	public async check(source: BoardImportSource, signal: AbortSignal): Promise<BoardImportSourceCheckResult> {
		const startedAt = Date.now();
		try {
			const result = await this.read(source, signal);
			if (!signal.aborted) {
				this.metrics.countCheck(source.type, result.status, Date.now() - startedAt);
			}

			return result;
		} catch {
			// The logger or the metrics failed. The check must not reject.
			return { sourceType: source.type, status: BoardImportSourceCheckStatus.NOT_CHECKED };
		}
	}

	public fileRequired(sourceType: string): BoardImportSourceCheckResult {
		const status = BoardImportSourceCheckStatus.FILE_REQUIRED;
		this.metrics.countStatus(sourceType, status);
		const result = { sourceType, status };

		return result;
	}

	private async read(source: BoardImportSource, signal: AbortSignal): Promise<BoardImportSourceCheckResult> {
		const reader = this.boardImportSourceReaderRegistryService.findByType(source.type);
		if (!reader) {
			return this.notChecked(source, 'no-reader');
		}
		// An aborted signal does not fire the abort event again.
		if (signal.aborted) {
			return this.notChecked(source, CALLER_STOPPED);
		}

		const controller = new AbortController();
		const abort = (): void => controller.abort();
		const timer = setTimeout(abort, this.config.timeoutInSeconds * MILLISECONDS_PER_SECOND);
		signal.addEventListener('abort', abort);

		try {
			const board = await Promise.race([
				reader.readSummary(source, controller.signal),
				this.rejectOnAbort(controller.signal),
			]);

			return { sourceType: source.type, status: BoardImportSourceCheckStatus.READABLE, board };
		} catch (error) {
			// The reader can map the abort to any error, so the signal decides.
			if (controller.signal.aborted) {
				return this.notChecked(source, signal.aborted ? CALLER_STOPPED : TIME_LIMIT_REACHED);
			}
			if (error instanceof BoardImportJobRejectedError) {
				const status = this.mapReason(error.reason, source);

				return status ? { sourceType: source.type, status } : this.notChecked(source, error.reason);
			}

			const reason = error instanceof Error ? error.constructor.name : typeof error;

			return this.notChecked(source, reason);
		} finally {
			clearTimeout(timer);
			signal.removeEventListener('abort', abort);
		}
	}

	// A reader that ignores the signal must not hold the check beyond the time limit.
	private async rejectOnAbort(signal: AbortSignal): Promise<never> {
		await new Promise<void>((resolve) => {
			signal.addEventListener('abort', () => resolve(), { once: true });
		});

		throw new Error(TIME_LIMIT_REACHED);
	}

	private mapReason(
		reason: BoardImportJobLogReason,
		source: BoardImportSource
	): BoardImportSourceCheckStatus | undefined {
		switch (reason) {
			case BoardImportJobLogReason.SOURCE_LINK_NOT_A_BOARD:
				return BoardImportSourceCheckStatus.LINK_NOT_A_BOARD;
			case BoardImportJobLogReason.SOURCE_NOT_READABLE:
				// The upload already rejects a file that the reader cannot read.
				return source.link === undefined ? undefined : BoardImportSourceCheckStatus.BOARD_NOT_SHARED;
			case BoardImportJobLogReason.SOURCE_BOARD_TYPE_NOT_SUPPORTED:
				return BoardImportSourceCheckStatus.BOARD_TYPE_NOT_SUPPORTED;
			case BoardImportJobLogReason.SOURCE_LINK_REJECTED:
			case BoardImportJobLogReason.SOURCE_TOO_MANY_REDIRECTS:
				return BoardImportSourceCheckStatus.BOARD_NOT_SHARED;
			default:
				return undefined;
		}
	}

	private notChecked(source: BoardImportSource, reason: string): BoardImportSourceCheckResult {
		this.logger.info('Source check not finished', { sourceType: source.type, reason });

		return { sourceType: source.type, status: BoardImportSourceCheckStatus.NOT_CHECKED };
	}
}
