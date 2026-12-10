import { BoardImportSourceErrorCode } from '../type';

// Codes of Node.js, axios and the import are constants like ECONNRESET or ERR_CANCELED. Another value is not logged.
const ERROR_CODE_PATTERN = /^[A-Z][A-Z0-9_]{0,63}$/;

export const toLoggableErrorCode = (code: unknown): string | undefined => {
	const loggableCode = typeof code === 'string' && ERROR_CODE_PATTERN.test(code) ? code : undefined;

	return loggableCode;
};

// A new attempt can help. The code and the status hold no data of the source, so the worker can log them.
export class BoardImportSourceTemporaryError extends Error {
	public readonly code: string;

	constructor(
		code: unknown,
		public readonly status?: number
	) {
		super('Temporary error of the source');
		this.code = toLoggableErrorCode(code) ?? BoardImportSourceErrorCode.REQUEST_FAILED;
	}
}
