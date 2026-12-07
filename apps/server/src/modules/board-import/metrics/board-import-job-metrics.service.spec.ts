import { Test, type TestingModule } from '@nestjs/testing';
import { register } from 'prom-client';
import { BoardImportJobLogReason, BoardImportJobStatus } from '../domain/type';
import { boardImportJobFactory } from '../testing';
import {
	BOARD_IMPORT_JOB_NOT_PUBLISHED_REASON,
	BoardImportJobMetricsService,
} from './board-import-job-metrics.service';

describe(BoardImportJobMetricsService.name, () => {
	let module: TestingModule;
	let service: BoardImportJobMetricsService;

	beforeAll(async () => {
		module = await Test.createTestingModule({
			providers: [BoardImportJobMetricsService],
		}).compile();

		service = module.get(BoardImportJobMetricsService);
	});

	afterAll(async () => {
		await module.close();
	});

	afterEach(() => {
		register.resetMetrics();
		jest.useRealTimers();
	});

	const getDurationCounts = async (): Promise<{ labels: object; value: number }[]> => {
		const { values } = await BoardImportJobMetricsService.jobDurationHistogram.get();
		const counts = values
			.filter((entry) => entry.metricName === 'sc_board_import_job_duration_seconds_sum')
			.map(({ labels, value }) => {
				return { labels, value };
			});

		return counts;
	};

	describe('countCreatedJob', () => {
		describe('when a job is created', () => {
			const setup = () => {
				const job = boardImportJobFactory.build();
				const expectedValues = [{ labels: { source: job.source.type }, value: 1 }];

				return { job, expectedValues };
			};

			it('should count the job for its source', async () => {
				const { job, expectedValues } = setup();

				service.countCreatedJob(job);

				const { values } = await BoardImportJobMetricsService.createdJobsCounter.get();
				expect(values).toEqual(expectedValues);
			});
		});
	});

	describe('countNotPublishedJob', () => {
		describe('when a job is not published', () => {
			const setup = () => {
				const job = boardImportJobFactory.build();
				const labels = { source: job.source.type, reason: BOARD_IMPORT_JOB_NOT_PUBLISHED_REASON };
				const expectedValues = [{ labels, value: 1 }];

				return { job, expectedValues };
			};

			it('should count the job as failed with its own reason', async () => {
				const { job, expectedValues } = setup();

				service.countNotPublishedJob(job);

				const { values } = await BoardImportJobMetricsService.failedJobsCounter.get();
				expect(values).toEqual(expectedValues);
			});
		});
	});

	describe('countFinishedJob', () => {
		describe('when the job started some time ago', () => {
			const setup = () => {
				const now = new Date('2026-01-01T00:10:00.000Z');
				jest.useFakeTimers({ now });

				const durationInSeconds = 90;
				const job = boardImportJobFactory.build({
					status: BoardImportJobStatus.RUNNING,
					startedAt: new Date(now.getTime() - durationInSeconds * 1000),
				});
				const expectedValues = [{ labels: { source: job.source.type }, value: 1 }];
				const expectedDurations = [
					{ labels: { source: job.source.type, status: BoardImportJobStatus.FINISHED }, value: durationInSeconds },
				];

				return { job, expectedValues, expectedDurations };
			};

			it('should count the job for its source', async () => {
				const { job, expectedValues } = setup();

				service.countFinishedJob(job);

				const { values } = await BoardImportJobMetricsService.finishedJobsCounter.get();
				expect(values).toEqual(expectedValues);
			});

			it('should record the time since the first start', async () => {
				const { job, expectedDurations } = setup();

				service.countFinishedJob(job);

				const durations = await getDurationCounts();
				expect(durations).toEqual(expectedDurations);
			});
		});
	});

	describe('countFailedJob', () => {
		describe('when the job started some time ago', () => {
			const setup = () => {
				const now = new Date('2026-01-01T00:10:00.000Z');
				jest.useFakeTimers({ now });

				const durationInSeconds = 30;
				const reason = BoardImportJobLogReason.SOURCE_NOT_READABLE;
				const job = boardImportJobFactory.build({
					status: BoardImportJobStatus.RUNNING,
					startedAt: new Date(now.getTime() - durationInSeconds * 1000),
				});
				const expectedValues = [{ labels: { source: job.source.type, reason }, value: 1 }];
				const expectedDurations = [
					{ labels: { source: job.source.type, status: BoardImportJobStatus.FAILED }, value: durationInSeconds },
				];

				return { job, reason, expectedValues, expectedDurations };
			};

			it('should count the job for its source and the reason', async () => {
				const { job, reason, expectedValues } = setup();

				service.countFailedJob(reason, job);

				const { values } = await BoardImportJobMetricsService.failedJobsCounter.get();
				expect(values).toEqual(expectedValues);
			});

			it('should record the time since the first start', async () => {
				const { job, reason, expectedDurations } = setup();

				service.countFailedJob(reason, job);

				const durations = await getDurationCounts();
				expect(durations).toEqual(expectedDurations);
			});
		});

		describe('when the job never started', () => {
			const setup = () => {
				const reason = BoardImportJobLogReason.MAX_ATTEMPTS;
				const job = boardImportJobFactory.build();

				return { job, reason };
			};

			it('should record no duration', async () => {
				const { job, reason } = setup();

				service.countFailedJob(reason, job);

				const durations = await getDurationCounts();
				expect(durations).toEqual([]);
			});
		});
	});

	describe('countUnreadableJob', () => {
		describe('when a job cannot be read', () => {
			const setup = () => {
				const labels = { source: 'unknown', reason: BoardImportJobLogReason.JOB_UNREADABLE };
				const expectedValues = [{ labels, value: 1 }];

				return { expectedValues };
			};

			it('should count a failed job with an unknown source', async () => {
				const { expectedValues } = setup();

				service.countUnreadableJob();

				const { values } = await BoardImportJobMetricsService.failedJobsCounter.get();
				expect(values).toEqual(expectedValues);
			});
		});
	});

	describe('countRetriedAttempt', () => {
		describe('when an attempt goes back to the queue', () => {
			const setup = () => {
				const job = boardImportJobFactory.build();
				const expectedValues = [{ labels: { source: job.source.type }, value: 1 }];

				return { job, expectedValues };
			};

			it('should count the attempt for the source of the job', async () => {
				const { job, expectedValues } = setup();

				service.countRetriedAttempt(job);

				const { values } = await BoardImportJobMetricsService.retriedAttemptsCounter.get();
				expect(values).toEqual(expectedValues);
			});
		});
	});
});
