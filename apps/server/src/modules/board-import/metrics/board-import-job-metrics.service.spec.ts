import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { Test, type TestingModule } from '@nestjs/testing';
import { register } from 'prom-client';
import { type BoardImportSourceDefinition } from '../domain/interface';
import { BoardImportSourceRegistryService } from '../domain/service/board-import-source-registry.service';
import { BoardImportJobLogReason, BoardImportJobStatus } from '../domain/type';
import { boardImportJobFactory } from '../testing';
import {
	BOARD_IMPORT_JOB_NOT_PUBLISHED_REASON,
	BoardImportFailureCause,
	BoardImportJobMetricsService,
} from './board-import-job-metrics.service';

describe(BoardImportJobMetricsService.name, () => {
	let module: TestingModule;
	let service: BoardImportJobMetricsService;
	let registry: DeepMocked<BoardImportSourceRegistryService>;

	beforeAll(async () => {
		module = await Test.createTestingModule({
			providers: [
				BoardImportJobMetricsService,
				{
					provide: BoardImportSourceRegistryService,
					useValue: createMock<BoardImportSourceRegistryService>(),
				},
			],
		}).compile();

		service = module.get(BoardImportJobMetricsService);
		registry = module.get(BoardImportSourceRegistryService);
	});

	afterAll(async () => {
		await module.close();
	});

	afterEach(() => {
		register.resetMetrics();
		jest.resetAllMocks();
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

	describe('onModuleInit', () => {
		describe('when sources are registered', () => {
			const setup = () => {
				const source = 'first-source';
				const definition = createMock<BoardImportSourceDefinition>({ type: source });
				registry.getAll.mockReturnValueOnce([definition]);

				const failedLabels = {
					import_source: source,
					reason: BoardImportJobLogReason.SOURCE_NOT_READABLE,
					cause: BoardImportFailureCause.SOURCE,
				};
				const unreadableLabels = {
					import_source: 'unknown',
					reason: BoardImportJobLogReason.JOB_UNREADABLE,
					cause: BoardImportFailureCause.SYSTEM,
				};
				const expectedDurationCounts = [BoardImportJobStatus.FINISHED, BoardImportJobStatus.FAILED].map((status) => {
					return { labels: { import_source: source, status }, value: 0 };
				});

				return { source, failedLabels, unreadableLabels, expectedDurationCounts };
			};

			it('should start the counters of each source with 0', async () => {
				const { source } = setup();

				service.onModuleInit();

				const counters = [
					BoardImportJobMetricsService.createdJobsCounter,
					BoardImportJobMetricsService.finishedJobsCounter,
					BoardImportJobMetricsService.retriedAttemptsCounter,
				];
				const results = await Promise.all(counters.map((counter) => counter.get()));
				for (const { values } of results) {
					expect(values).toEqual([{ labels: { import_source: source }, value: 0 }]);
				}
			});

			it('should start the failed jobs of each source and reason with 0', async () => {
				const { failedLabels } = setup();

				service.onModuleInit();

				const { values } = await BoardImportJobMetricsService.failedJobsCounter.get();
				expect(values).toContainEqual({ labels: failedLabels, value: 0 });
			});

			it('should start the jobs that cannot be read with 0', async () => {
				const { unreadableLabels } = setup();

				service.onModuleInit();

				const { values } = await BoardImportJobMetricsService.failedJobsCounter.get();
				expect(values).toContainEqual({ labels: unreadableLabels, value: 0 });
			});

			it('should start the durations of each source and end status with 0', async () => {
				const { expectedDurationCounts } = setup();

				service.onModuleInit();

				const durationCounts = await getDurationCounts();
				expect(durationCounts).toEqual(expectedDurationCounts);
			});

			it('should start the wait times of each source with 0', async () => {
				const { source } = setup();

				service.onModuleInit();

				const { values } = await BoardImportJobMetricsService.jobWaitHistogram.get();
				const waitCounts = values.filter((entry) => entry.metricName === 'sc_board_import_job_wait_seconds_count');
				expect(waitCounts).toEqual([expect.objectContaining({ labels: { import_source: source }, value: 0 })]);
			});
		});
	});

	describe('countCreatedJob', () => {
		describe('when a job is created', () => {
			const setup = () => {
				const job = boardImportJobFactory.build();
				const expectedValues = [{ labels: { import_source: job.source.type }, value: 1 }];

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
				const cause = BoardImportFailureCause.SYSTEM;
				const labels = { import_source: job.source.type, reason: BOARD_IMPORT_JOB_NOT_PUBLISHED_REASON, cause };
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

	describe('countStartedAttempt', () => {
		const getWaitSums = async (): Promise<{ labels: object; value: number }[]> => {
			const { values } = await BoardImportJobMetricsService.jobWaitHistogram.get();
			const sums = values
				.filter((entry) => entry.metricName === 'sc_board_import_job_wait_seconds_sum')
				.map(({ labels, value }) => {
					return { labels, value };
				});

			return sums;
		};

		describe('when the job starts for the first time', () => {
			const setup = () => {
				const waitInSeconds = 45;
				const startedAt = new Date('2026-01-01T00:10:00.000Z');
				const job = boardImportJobFactory.build({
					status: BoardImportJobStatus.RUNNING,
					attempts: 1,
					createdAt: new Date(startedAt.getTime() - waitInSeconds * 1000),
					startedAt,
				});
				const expectedWaits = [{ labels: { import_source: job.source.type }, value: waitInSeconds }];

				return { job, expectedWaits };
			};

			it('should record the time from the creation to the start', async () => {
				const { job, expectedWaits } = setup();

				service.countStartedAttempt(job);

				const waits = await getWaitSums();
				expect(waits).toEqual(expectedWaits);
			});
		});

		describe('when the job starts again', () => {
			const setup = () => {
				const startedAt = new Date('2026-01-01T00:10:00.000Z');
				const job = boardImportJobFactory.build({
					status: BoardImportJobStatus.RUNNING,
					attempts: 2,
					createdAt: new Date(startedAt.getTime() - 1000),
					startedAt,
				});

				return { job };
			};

			it('should record no wait', async () => {
				const { job } = setup();

				service.countStartedAttempt(job);

				const waits = await getWaitSums();
				expect(waits).toEqual([]);
			});
		});

		describe('when the start date is before the creation date', () => {
			const setup = () => {
				const startedAt = new Date('2026-01-01T00:10:00.000Z');
				const job = boardImportJobFactory.build({
					status: BoardImportJobStatus.RUNNING,
					attempts: 1,
					createdAt: new Date(startedAt.getTime() + 1000),
					startedAt,
				});
				const expectedWaits = [{ labels: { import_source: job.source.type }, value: 0 }];

				return { job, expectedWaits };
			};

			it('should record a wait of 0', async () => {
				const { job, expectedWaits } = setup();

				service.countStartedAttempt(job);

				const waits = await getWaitSums();
				expect(waits).toEqual(expectedWaits);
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
				const expectedValues = [{ labels: { import_source: job.source.type }, value: 1 }];
				const expectedDurations = [
					{
						labels: { import_source: job.source.type, status: BoardImportJobStatus.FINISHED },
						value: durationInSeconds,
					},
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
				const cause = BoardImportFailureCause.SOURCE;
				const job = boardImportJobFactory.build({
					status: BoardImportJobStatus.RUNNING,
					startedAt: new Date(now.getTime() - durationInSeconds * 1000),
				});
				const expectedValues = [{ labels: { import_source: job.source.type, reason, cause }, value: 1 }];
				const expectedDurations = [
					{ labels: { import_source: job.source.type, status: BoardImportJobStatus.FAILED }, value: durationInSeconds },
				];

				return { job, reason, expectedValues, expectedDurations };
			};

			it('should count the job for its source, the reason and the cause of the reason', async () => {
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

	describe('countRemovedOverdueJob', () => {
		describe('when the user removes an overdue job that started', () => {
			const setup = () => {
				const cause = BoardImportFailureCause.SYSTEM;
				const job = boardImportJobFactory.build({
					status: BoardImportJobStatus.RUNNING,
					startedAt: new Date('2026-01-01T00:00:00.000Z'),
				});
				const labels = { import_source: job.source.type, reason: BoardImportJobLogReason.MAX_DURATION, cause };
				const expectedValues = [{ labels, value: 1 }];

				return { job, expectedValues };
			};

			it('should count the job as failed with the reason max-duration', async () => {
				const { job, expectedValues } = setup();

				service.countRemovedOverdueJob(job);

				const { values } = await BoardImportJobMetricsService.failedJobsCounter.get();
				expect(values).toEqual(expectedValues);
			});

			it('should record no duration', async () => {
				const { job } = setup();

				service.countRemovedOverdueJob(job);

				const durations = await getDurationCounts();
				expect(durations).toEqual([]);
			});
		});
	});

	describe('countUnreadableJob', () => {
		describe('when a job cannot be read', () => {
			const setup = () => {
				const cause = BoardImportFailureCause.SYSTEM;
				const labels = { import_source: 'unknown', reason: BoardImportJobLogReason.JOB_UNREADABLE, cause };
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
				const expectedValues = [{ labels: { import_source: job.source.type }, value: 1 }];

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
