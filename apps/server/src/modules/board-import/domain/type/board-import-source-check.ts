import { type BoardImportSourceSummary } from './board-import-source-summary';

export enum BoardImportSourceCheckStatus {
	READABLE = 'READABLE',
	LINK_NOT_A_BOARD = 'LINK_NOT_A_BOARD',
	BOARD_NOT_SHARED = 'BOARD_NOT_SHARED',
	BOARD_TYPE_NOT_SUPPORTED = 'BOARD_TYPE_NOT_SUPPORTED',
	FILE_NOT_READABLE = 'FILE_NOT_READABLE',
	FILE_REQUIRED = 'FILE_REQUIRED',
	NOT_CHECKED = 'NOT_CHECKED',
}

export interface BoardImportSourceCheckResult {
	sourceType: string;
	status: BoardImportSourceCheckStatus;
	board?: BoardImportSourceSummary;
}
