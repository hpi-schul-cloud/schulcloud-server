// A new attempt can help. The detail and the status hold no data of the source, so the worker can log them.
export class BoardImportSourceTemporaryError extends Error {
	constructor(
		public readonly detail: string,
		public readonly status?: number
	) {
		super('Temporary error of the source');
	}
}
