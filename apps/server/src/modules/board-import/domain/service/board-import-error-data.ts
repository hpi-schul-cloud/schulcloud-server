import { isAxiosError } from 'axios';
import { BoardImportSourceTemporaryError } from '../error';

export interface BoardImportErrorData {
	errorType: string;
	errorCode?: string;
	errorDetail?: string;
	status?: number;
}

// Codes of Node.js and axios are constants like ECONNRESET or ERR_CANCELED. Another value is not logged.
const ERROR_CODE_PATTERN = /^[A-Z][A-Z0-9_]{0,63}$/;

export const toLoggableErrorCode = (code: unknown): string | undefined => {
	const loggableCode = typeof code === 'string' && ERROR_CODE_PATTERN.test(code) ? code : undefined;

	return loggableCode;
};

const getStatus = (error: unknown): number | undefined => {
	if (error instanceof BoardImportSourceTemporaryError) {
		return error.status;
	}
	const status = isAxiosError(error) ? error.response?.status : undefined;

	return status;
};

// Gives only data that is safe to log. The message and the other fields of an error can contain contents or links
// of the source.
export const getBoardImportErrorData = (error: unknown): BoardImportErrorData => {
	const errorType = error instanceof Error ? error.constructor.name : typeof error;
	const code: unknown = error instanceof Error && 'code' in error ? error.code : undefined;
	const errorCode = typeof code === 'number' ? String(code) : toLoggableErrorCode(code);
	const errorDetail = error instanceof BoardImportSourceTemporaryError ? error.detail : undefined;
	const errorData = { errorType, errorCode, errorDetail, status: getStatus(error) };

	return errorData;
};
