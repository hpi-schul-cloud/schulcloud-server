// Why the import did not transfer a file of the source and continues without it.
export enum BoardImportFileTransferFailure {
	TOO_LARGE = 'too-large',
	NOT_AVAILABLE = 'not-available',
	REFUSED = 'refused',
	TIME_LIMIT = 'time-limit',
	LAST_ATTEMPT = 'last-attempt',
}
