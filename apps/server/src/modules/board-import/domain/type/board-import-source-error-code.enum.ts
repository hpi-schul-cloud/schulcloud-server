// The codes that the import sets. The error of a failed request has the code of the network error, for example ECONNRESET.
export enum BoardImportSourceErrorCode {
	REQUEST_FAILED = 'REQUEST_FAILED',
	TEMPORARY_STATUS = 'TEMPORARY_STATUS',
	STREAM_FAILED = 'STREAM_FAILED',
	UNEXPECTED_STATUS = 'UNEXPECTED_STATUS',
	INVALID_ANSWER = 'INVALID_ANSWER',
	SOURCE_ERROR = 'SOURCE_ERROR',
}
