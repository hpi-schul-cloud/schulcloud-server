export enum BoardImportJobStatus {
	WAITING = 'waiting',
	RUNNING = 'running',
	FINISHED = 'finished',
	FAILED = 'failed',
}

// The statuses of a job without an end status.
export const BOARD_IMPORT_OPEN_JOB_STATUSES = [BoardImportJobStatus.WAITING, BoardImportJobStatus.RUNNING];
