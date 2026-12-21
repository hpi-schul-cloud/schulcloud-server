// A file of the source is larger than the import permits. The error holds no data of the file.
export class BoardImportSourceFileTooLargeError extends Error {
	constructor() {
		super('File of the source too large');
	}
}
