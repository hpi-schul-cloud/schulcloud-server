import { type BoardImportJobStatus } from './board-import-job-status.enum';

export interface BoardImportJobCount {
	sourceType: string;
	status: BoardImportJobStatus;
	count: number;
}
