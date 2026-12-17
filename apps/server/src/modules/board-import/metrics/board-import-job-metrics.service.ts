import { Injectable, type OnModuleInit } from '@nestjs/common';
import { Counter, Histogram } from 'prom-client';
import { type BoardImportJob } from '../domain/do';
import { BoardImportSourceRegistryService } from '../domain/service/board-import-source-registry.service';
import { BoardImportJobLogReason, BoardImportJobStatus } from '../domain/type';
import { MILLISECONDS_PER_SECOND } from '../board-import.constants';

const UNKNOWN_SOURCE = 'unknown';

export const BOARD_IMPORT_JOB_NOT_PUBLISHED_REASON = 'job-not-published';

type FailureReason = BoardImportJobLogReason | typeof BOARD_IMPORT_JOB_NOT_PUBLISHED_REASON;

export enum BoardImportFailureCause {
	// The account of the user or the rights of the user changed after the start of the import.
	USER = 'user',
	// The source did not give a board that the import can read.
	SOURCE = 'source',
	// The import itself did not work. This includes a source that stays unreachable until the job has no attempts or
	// time left, so this cause does not always show a fault of the service.
	SYSTEM = 'system',
}

const FAILURE_CAUSES: Record<FailureReason, BoardImportFailureCause> = {
	[BoardImportJobLogReason.USER_NOT_FOUND]: BoardImportFailureCause.USER,
	[BoardImportJobLogReason.ACCOUNT_NOT_FOUND]: BoardImportFailureCause.USER,
	[BoardImportJobLogReason.ACCOUNT_DEACTIVATED]: BoardImportFailureCause.USER,
	[BoardImportJobLogReason.BOARD_API_FORBIDDEN]: BoardImportFailureCause.USER,
	[BoardImportJobLogReason.SOURCE_LINK_REJECTED]: BoardImportFailureCause.SOURCE,
	[BoardImportJobLogReason.SOURCE_LINK_NOT_A_BOARD]: BoardImportFailureCause.SOURCE,
	[BoardImportJobLogReason.SOURCE_NOT_READABLE]: BoardImportFailureCause.SOURCE,
	[BoardImportJobLogReason.SOURCE_RESPONSE_TOO_LARGE]: BoardImportFailureCause.SOURCE,
	[BoardImportJobLogReason.SOURCE_TOO_MANY_REDIRECTS]: BoardImportFailureCause.SOURCE,
	[BoardImportJobLogReason.SOURCE_FILE_NOT_READABLE]: BoardImportFailureCause.SOURCE,
	[BoardImportJobLogReason.SOURCE_BOARD_TYPE_NOT_SUPPORTED]: BoardImportFailureCause.SOURCE,
	[BoardImportJobLogReason.SOURCE_UNKNOWN]: BoardImportFailureCause.SYSTEM,
	[BoardImportJobLogReason.PLAN_VERSION_NOT_SUPPORTED]: BoardImportFailureCause.SYSTEM,
	[BoardImportJobLogReason.MAX_ATTEMPTS]: BoardImportFailureCause.SYSTEM,
	[BoardImportJobLogReason.MAX_DURATION]: BoardImportFailureCause.SYSTEM,
	[BoardImportJobLogReason.JOB_NOT_FOUND]: BoardImportFailureCause.SYSTEM,
	[BoardImportJobLogReason.JOB_CLOSED]: BoardImportFailureCause.SYSTEM,
	[BoardImportJobLogReason.OUTDATED_ATTEMPT]: BoardImportFailureCause.SYSTEM,
	[BoardImportJobLogReason.JOB_UNREADABLE]: BoardImportFailureCause.SYSTEM,
	[BOARD_IMPORT_JOB_NOT_PUBLISHED_REASON]: BoardImportFailureCause.SYSTEM,
};

// A value from a board, a link or a user must never be a label.
// The monitoring writes the name of the cluster to the label `source`, so no metric uses this label name.
@Injectable()
export class BoardImportJobMetricsService implements OnModuleInit {
	public static readonly createdJobsCounter = new Counter({
		name: 'sc_board_import_jobs_created_total',
		help: 'Number of import jobs that the import API created',
		labelNames: ['import_source'],
	});

	public static readonly finishedJobsCounter = new Counter({
		name: 'sc_board_import_jobs_finished_total',
		help: 'Number of import jobs with the end status finished',
		labelNames: ['import_source'],
	});

	public static readonly failedJobsCounter = new Counter({
		name: 'sc_board_import_jobs_failed_total',
		help: 'Number of import jobs with the end status failed',
		labelNames: ['import_source', 'reason', 'cause'],
	});

	public static readonly retriedAttemptsCounter = new Counter({
		name: 'sc_board_import_job_attempts_retried_total',
		help: 'Number of attempts that go back to the queue after an error in the import run',
		labelNames: ['import_source'],
	});

	public static readonly jobDurationHistogram = new Histogram({
		name: 'sc_board_import_job_duration_seconds',
		help: 'Time from the first start of an import job to its end status',
		labelNames: ['import_source', 'status'],
		buckets: [0.5, 1, 2.5, 5, 10, 20, 30, 60, 120, 300, 600, 1500],
	});

	public static readonly jobWaitHistogram = new Histogram({
		name: 'sc_board_import_job_wait_seconds',
		help: 'Time from the creation of an import job to its first start',
		labelNames: ['import_source'],
		buckets: [1, 2.5, 5, 10, 20, 30, 60, 120, 300, 600, 1800],
	});

	constructor(private readonly boardImportSourceRegistryService: BoardImportSourceRegistryService) {}

	// A series must start with 0. Otherwise increase() takes the first event as the start value and does not count it.
	public onModuleInit(): void {
		const sources = this.boardImportSourceRegistryService.getAll().map((definition) => definition.type);
		const reasons = Object.keys(FAILURE_CAUSES) as FailureReason[];

		for (const source of sources) {
			BoardImportJobMetricsService.createdJobsCounter.inc({ import_source: source }, 0);
			BoardImportJobMetricsService.finishedJobsCounter.inc({ import_source: source }, 0);
			BoardImportJobMetricsService.retriedAttemptsCounter.inc({ import_source: source }, 0);
			BoardImportJobMetricsService.jobWaitHistogram.zero({ import_source: source });
			for (const status of [BoardImportJobStatus.FINISHED, BoardImportJobStatus.FAILED]) {
				BoardImportJobMetricsService.jobDurationHistogram.zero({ import_source: source, status });
			}
			for (const reason of reasons) {
				this.countFailure(source, reason, 0);
			}
		}
		this.countFailure(UNKNOWN_SOURCE, BoardImportJobLogReason.JOB_UNREADABLE, 0);
	}

	public countCreatedJob(job: BoardImportJob): void {
		BoardImportJobMetricsService.createdJobsCounter.inc({ import_source: job.source.type });
	}

	public countNotPublishedJob(job: BoardImportJob): void {
		this.countFailure(job.source.type, BOARD_IMPORT_JOB_NOT_PUBLISHED_REASON);
	}

	// Only the first start of a job ends its wait. A later attempt starts after a failed one, not after the creation.
	public countStartedAttempt(job: BoardImportJob): void {
		if (job.attempts !== 1 || !job.startedAt) {
			return;
		}
		// The API sets the creation date and the worker sets the start, so a clock difference between them can make the
		// difference negative.
		const waitInMs = Math.max(0, job.startedAt.getTime() - job.createdAt.getTime());
		const waitInSeconds = waitInMs / MILLISECONDS_PER_SECOND;

		BoardImportJobMetricsService.jobWaitHistogram.observe({ import_source: job.source.type }, waitInSeconds);
	}

	public countFinishedJob(job: BoardImportJob): void {
		BoardImportJobMetricsService.finishedJobsCounter.inc({ import_source: job.source.type });
		this.observeDuration(job, BoardImportJobStatus.FINISHED);
	}

	public countFailedJob(reason: BoardImportJobLogReason, job: BoardImportJob): void {
		this.countFailure(job.source.type, reason);
		this.observeDuration(job, BoardImportJobStatus.FAILED);
	}

	// The time until the user removes the job is not a job duration, so this records none.
	public countRemovedOverdueJob(job: BoardImportJob): void {
		this.countFailure(job.source.type, BoardImportJobLogReason.MAX_DURATION);
	}

	// A job that the worker cannot read has no known source.
	public countUnreadableJob(): void {
		this.countFailure(UNKNOWN_SOURCE, BoardImportJobLogReason.JOB_UNREADABLE);
	}

	public countRetriedAttempt(job: BoardImportJob): void {
		BoardImportJobMetricsService.retriedAttemptsCounter.inc({ import_source: job.source.type });
	}

	private countFailure(source: string, reason: FailureReason, value = 1): void {
		BoardImportJobMetricsService.failedJobsCounter.inc(
			{ import_source: source, reason, cause: FAILURE_CAUSES[reason] },
			value
		);
	}

	private observeDuration(job: BoardImportJob, status: BoardImportJobStatus): void {
		if (!job.startedAt) {
			return;
		}
		const durationInSeconds = (Date.now() - job.startedAt.getTime()) / MILLISECONDS_PER_SECOND;

		BoardImportJobMetricsService.jobDurationHistogram.observe(
			{ import_source: job.source.type, status },
			durationInSeconds
		);
	}
}
