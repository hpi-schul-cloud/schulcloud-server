import { Injectable } from '@nestjs/common';
import { Counter, Histogram } from 'prom-client';
import { type BoardImportJob } from '../domain/do';
import { BoardImportJobLogReason, BoardImportJobStatus } from '../domain/type';

const MILLISECONDS_PER_SECOND = 1000;

const UNKNOWN_SOURCE = 'unknown';

export const BOARD_IMPORT_JOB_NOT_PUBLISHED_REASON = 'job-not-published';

// The labels are the source type, the status and the reason only. A value from a board, a link or a user must never
// be a label.
@Injectable()
export class BoardImportJobMetricsService {
	public static readonly createdJobsCounter = new Counter({
		name: 'sc_board_import_jobs_created_total',
		help: 'Number of import jobs that the import API created',
		labelNames: ['source'],
	});

	public static readonly finishedJobsCounter = new Counter({
		name: 'sc_board_import_jobs_finished_total',
		help: 'Number of import jobs with the end status finished',
		labelNames: ['source'],
	});

	public static readonly failedJobsCounter = new Counter({
		name: 'sc_board_import_jobs_failed_total',
		help: 'Number of import jobs with the end status failed',
		labelNames: ['source', 'reason'],
	});

	public static readonly retriedAttemptsCounter = new Counter({
		name: 'sc_board_import_job_attempts_retried_total',
		help: 'Number of attempts that ended with an error and go back to the queue',
		labelNames: ['source'],
	});

	public static readonly jobDurationHistogram = new Histogram({
		name: 'sc_board_import_job_duration_seconds',
		help: 'Time from the first start of an import job to its end status',
		labelNames: ['source', 'status'],
		buckets: [5, 15, 30, 60, 120, 180, 300, 600, 900, 1200, 1500, 1800],
	});

	public countCreatedJob(job: BoardImportJob): void {
		BoardImportJobMetricsService.createdJobsCounter.inc({ source: job.source.type });
	}

	public countNotPublishedJob(job: BoardImportJob): void {
		BoardImportJobMetricsService.failedJobsCounter.inc({
			source: job.source.type,
			reason: BOARD_IMPORT_JOB_NOT_PUBLISHED_REASON,
		});
	}

	public countFinishedJob(job: BoardImportJob): void {
		BoardImportJobMetricsService.finishedJobsCounter.inc({ source: job.source.type });
		this.observeDuration(job, BoardImportJobStatus.FINISHED);
	}

	public countFailedJob(reason: BoardImportJobLogReason, job: BoardImportJob): void {
		BoardImportJobMetricsService.failedJobsCounter.inc({ source: job.source.type, reason });
		this.observeDuration(job, BoardImportJobStatus.FAILED);
	}

	// A job that the worker cannot read has no known source.
	public countUnreadableJob(): void {
		BoardImportJobMetricsService.failedJobsCounter.inc({
			source: UNKNOWN_SOURCE,
			reason: BoardImportJobLogReason.JOB_UNREADABLE,
		});
	}

	public countRetriedAttempt(job: BoardImportJob): void {
		BoardImportJobMetricsService.retriedAttemptsCounter.inc({ source: job.source.type });
	}

	private observeDuration(job: BoardImportJob, status: BoardImportJobStatus): void {
		if (!job.startedAt) {
			return;
		}
		const durationInSeconds = (Date.now() - job.startedAt.getTime()) / MILLISECONDS_PER_SECOND;

		BoardImportJobMetricsService.jobDurationHistogram.observe({ source: job.source.type, status }, durationInSeconds);
	}
}
