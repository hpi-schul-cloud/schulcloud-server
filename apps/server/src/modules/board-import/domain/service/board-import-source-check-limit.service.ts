import { Inject, Injectable } from '@nestjs/common';
import { type EntityId } from '@shared/domain/types';
import { BOARD_IMPORT_SOURCE_CHECK_CONFIG_TOKEN, BoardImportSourceCheckConfig } from '../../board-import.config';
import { MILLISECONDS_PER_SECOND } from '../../board-import.constants';
import { BoardImportSourceCheckLimitReachedLoggableException } from '../error';

// The counters are in the memory of one process. Each replica of the API counts on its own.
@Injectable()
export class BoardImportSourceCheckLimitService {
	private readonly windows = new Map<EntityId, { windowStart: number; count: number }>();

	private readonly runningChecks = new Map<EntityId, number>();

	constructor(@Inject(BOARD_IMPORT_SOURCE_CHECK_CONFIG_TOKEN) private readonly config: BoardImportSourceCheckConfig) {}

	// Returns the function that the caller must call when the check ends. A check above the number of parallel checks
	// does not count in the window.
	public startCheck(userId: EntityId): () => void {
		const runningChecks = this.runningChecks.get(userId) ?? 0;
		if (runningChecks >= this.config.maxParallelChecksPerUser) {
			throw new BoardImportSourceCheckLimitReachedLoggableException(userId);
		}
		this.countInWindow(userId);
		this.runningChecks.set(userId, runningChecks + 1);

		const endCheck = (): void => {
			const remainingChecks = (this.runningChecks.get(userId) ?? 1) - 1;
			if (remainingChecks > 0) {
				this.runningChecks.set(userId, remainingChecks);
			} else {
				this.runningChecks.delete(userId);
			}
		};

		return endCheck;
	}

	private countInWindow(userId: EntityId): void {
		const now = Date.now();
		this.removeEndedWindows(now);

		const window = this.windows.get(userId) ?? { windowStart: now, count: 0 };
		if (window.count >= this.config.maxChecksPerUser) {
			throw new BoardImportSourceCheckLimitReachedLoggableException(userId);
		}

		window.count += 1;
		this.windows.set(userId, window);
	}

	private removeEndedWindows(now: number): void {
		const windowInMilliseconds = this.config.limitWindowInSeconds * MILLISECONDS_PER_SECOND;

		for (const [userId, window] of this.windows) {
			if (now - window.windowStart >= windowInMilliseconds) {
				this.windows.delete(userId);
			}
		}
	}
}
