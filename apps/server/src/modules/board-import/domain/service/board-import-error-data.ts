import { isAxiosError } from 'axios';
import { BoardImportSourceTemporaryError, toLoggableErrorCode } from '../error';

export interface BoardImportErrorData {
	errorType: string;
	errorCode?: string;
	status?: number;
}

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
	const errorData = { errorType, errorCode, status: getStatus(error) };

	return errorData;
};
