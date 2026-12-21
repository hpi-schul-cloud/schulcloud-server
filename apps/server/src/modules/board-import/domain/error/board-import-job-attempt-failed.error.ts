// The attempt failed and the job has attempts left.
export class BoardImportJobAttemptFailedError extends Error {
	constructor(public readonly attempts: number) {
		super('Board import job attempt failed');
	}
}
