import { type BoardImportFileTransferFailure } from './board-import-file-transfer-failure.enum';

export interface BoardImportFileTransferResult {
	// Why the import must continue without the file. Without it, the element has the file.
	failure?: BoardImportFileTransferFailure;
	// The title that the content of the file names. Only a file that this attempt transferred can have it.
	title?: string;
}
