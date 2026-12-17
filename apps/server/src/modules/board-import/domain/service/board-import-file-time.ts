import { type BoardImportConfig } from '../../board-import.config';
import { type BoardImportJob } from '../do';

const MILLISECONDS_PER_MINUTE = 60 * 1000;

// All files of a job share a time that counts from the first start of the job. The rest of the maximum duration of
// the job is for the other content of the board. See ADR 0022.
export const getRemainingFileTimeInMs = (job: BoardImportJob, config: BoardImportConfig): number => {
	const now = new Date();
	const jobFileTransferTimeInMs = config.jobFileTransferTimeInMinutes * MILLISECONDS_PER_MINUTE;
	const remainingTimeInMs = job.getDeadline(jobFileTransferTimeInMs, now).getTime() - now.getTime();

	return remainingTimeInMs;
};
