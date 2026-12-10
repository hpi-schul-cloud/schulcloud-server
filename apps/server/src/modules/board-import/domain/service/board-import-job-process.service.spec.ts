import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { Logger } from '@infra/logger';
import { Test, type TestingModule } from '@nestjs/testing';
import { BOARD_IMPORT_CONFIG_TOKEN, BoardImportConfig } from '../../board-import.config';
import { BoardImportJobMetricsService } from '../../metrics';
import { boardImportJobFactory } from '../../testing';
import {
	BoardImportJobAttemptFailedError,
	BoardImportJobRejectedError,
	BoardImportJobUnreadableError,
	BoardImportSourceTemporaryError,
} from '../error';
import { BOARD_IMPORT_JOB_REPO, type BoardImportJobRepo } from '../interface';
import { BoardImportJobLogReason, BoardImportJobStatus } from '../type';
import { BoardImportJobProcessService } from './board-import-job-process.service';
import { BoardImportRunnerService } from './board-import-runner.service';

describe(BoardImportJobProcessService.name, () => {
	let module: TestingModule;
	let service: BoardImportJobProcessService;
	let repo: DeepMocked<BoardImportJobRepo>;
	let runner: DeepMocked<BoardImportRunnerService>;
	let logger: DeepMocked<Logger>;
	let metrics: DeepMocked<BoardImportJobMetricsService>;
	let config: BoardImportConfig;

	beforeAll(async () => {
		module = await Test.createTestingModule({
			providers: [
				BoardImportJobProcessService,
				{
					provide: BOARD_IMPORT_JOB_REPO,
					useValue: createMock<BoardImportJobRepo>(),
				},
				{
					provide: BoardImportJobMetricsService,
					useValue: createMock<BoardImportJobMetricsService>(),
				},
				{
					provide: BOARD_IMPORT_CONFIG_TOKEN,
					useValue: new BoardImportConfig(),
				},
				{
					provide: BoardImportRunnerService,
					useValue: createMock<BoardImportRunnerService>(),
				},
				{
					provide: Logger,
					useValue: createMock<Logger>(),
				},
			],
		}).compile();

		service = module.get(BoardImportJobProcessService);
		repo = module.get(BOARD_IMPORT_JOB_REPO);
		runner = module.get(BoardImportRunnerService);
		logger = module.get(Logger);
		metrics = module.get(BoardImportJobMetricsService);
		config = module.get(BOARD_IMPORT_CONFIG_TOKEN);
	});

	afterAll(async () => {
		await module.close();
	});

	afterEach(() => {
		jest.resetAllMocks();
		jest.useRealTimers();
	});

	describe('process', () => {
		describe('when the job is waiting', () => {
			const setup = () => {
				const now = new Date('2026-01-01T00:00:00.000Z');
				jest.useFakeTimers({ now });

				const job = boardImportJobFactory.build();
				const startedJob = boardImportJobFactory.build({
					id: job.id,
					status: BoardImportJobStatus.RUNNING,
					attempts: 1,
					startedAt: now,
				});

				repo.findById.mockResolvedValueOnce(job);
				repo.startAttempt.mockResolvedValueOnce(startedJob);
				runner.run.mockResolvedValueOnce();
				repo.finishAttempt.mockResolvedValueOnce(true);

				return { job, startedJob, now };
			};

			it('should start the attempt before the import runs', async () => {
				const { job, startedJob, now } = setup();

				await service.process(job.id);

				expect(repo.startAttempt).toHaveBeenCalledWith(job.id, now);
				expect(runner.run).toHaveBeenCalledWith(startedJob, expect.any(AbortSignal));
				expect(repo.startAttempt.mock.invocationCallOrder[0]).toBeLessThan(runner.run.mock.invocationCallOrder[0]);
			});

			it('should store the status finished for the attempt after the import', async () => {
				const { job, startedJob } = setup();

				await service.process(job.id);

				expect(repo.finishAttempt).toHaveBeenCalledTimes(1);
				expect(repo.finishAttempt).toHaveBeenCalledWith(startedJob.id, startedJob.attempts);
				expect(runner.run.mock.invocationCallOrder[0]).toBeLessThan(repo.finishAttempt.mock.invocationCallOrder[0]);
			});

			it('should abort the signal after the import', async () => {
				const { job } = setup();

				await service.process(job.id);

				const signal = runner.run.mock.calls[0][1];
				expect(signal.aborted).toEqual(true);
			});

			it('should log the start and the end with the job id', async () => {
				const { job, startedJob } = setup();

				await service.process(job.id);

				const logData = { jobId: job.id, attempts: startedJob.attempts };
				expect(logger.info).toHaveBeenNthCalledWith(1, 'Board import job started', logData);
				expect(logger.info).toHaveBeenNthCalledWith(2, 'Board import job finished', logData);
			});

			it('should count the started attempt and the finished job', async () => {
				const { job, startedJob } = setup();

				await service.process(job.id);

				expect(metrics.countStartedAttempt).toHaveBeenCalledWith(startedJob);
				expect(metrics.countFinishedJob).toHaveBeenCalledWith(startedJob);
			});
		});

		describe('when the job is delivered again and has attempts left', () => {
			const setup = () => {
				const attempts = config.jobMaxAttempts - 1;
				const startedAt = new Date();
				const job = boardImportJobFactory.build({ status: BoardImportJobStatus.RUNNING, attempts, startedAt });
				const startedJob = boardImportJobFactory.build({
					id: job.id,
					status: BoardImportJobStatus.RUNNING,
					attempts: attempts + 1,
					startedAt,
				});

				repo.findById.mockResolvedValueOnce(job);
				repo.startAttempt.mockResolvedValueOnce(startedJob);
				runner.run.mockResolvedValueOnce();
				repo.finishAttempt.mockResolvedValueOnce(true);

				return { job, startedJob };
			};

			it('should process the job again', async () => {
				const { job, startedJob } = setup();

				await service.process(job.id);

				expect(runner.run).toHaveBeenCalledWith(startedJob, expect.any(AbortSignal));
				expect(repo.finishAttempt).toHaveBeenCalledWith(startedJob.id, startedJob.attempts);
			});
		});

		describe('when the job gets an end status between the read and the start', () => {
			const setup = () => {
				const job = boardImportJobFactory.build();
				const logEntry = [
					'Board import job skipped',
					{ jobId: job.id, reason: BoardImportJobLogReason.JOB_CLOSED },
				] as const;

				repo.findById.mockResolvedValueOnce(job);
				repo.startAttempt.mockResolvedValueOnce(null);

				return { job, logEntry };
			};

			it('should resolve and do no work', async () => {
				const { job, logEntry } = setup();

				await service.process(job.id);

				expect(runner.run).not.toHaveBeenCalled();
				expect(repo.finishAttempt).not.toHaveBeenCalled();
				expect(repo.failAttempt).not.toHaveBeenCalled();
				expect(logger.warning).toHaveBeenCalledWith(...logEntry);
			});
		});

		describe('when the job has no attempts left', () => {
			const setup = () => {
				const attempts = config.jobMaxAttempts;
				const job = boardImportJobFactory.build({
					status: BoardImportJobStatus.RUNNING,
					attempts,
					startedAt: new Date(),
				});
				const logEntry = [
					'Board import job failed',
					{ jobId: job.id, userId: job.userId, reason: BoardImportJobLogReason.MAX_ATTEMPTS, attempts: attempts },
				] as const;

				repo.findById.mockResolvedValueOnce(job);
				repo.failAttempt.mockResolvedValueOnce(true);

				return { job, logEntry };
			};

			it('should save the status failed and not run the import', async () => {
				const { job, logEntry } = setup();

				await service.process(job.id);

				expect(repo.failAttempt).toHaveBeenCalledWith(job.id, job.attempts, logEntry[1].reason);
				expect(runner.run).not.toHaveBeenCalled();
				expect(logger.warning).toHaveBeenCalledWith(...logEntry);
			});

			it('should count the failed job with the reason', async () => {
				const { job, logEntry } = setup();

				await service.process(job.id);

				expect(metrics.countFailedJob).toHaveBeenCalledWith(logEntry[1].reason, job);
			});
		});

		describe('when the job is delivered again after its maximum duration', () => {
			const setup = () => {
				const now = new Date('2026-01-01T12:00:00.000Z');
				jest.useFakeTimers({ now });

				const startedAt = new Date(now.getTime() - config.jobMaxDurationInMinutes * 60 * 1000);
				const job = boardImportJobFactory.build({ status: BoardImportJobStatus.RUNNING, attempts: 1, startedAt });
				const logEntry = [
					'Board import job failed',
					{ jobId: job.id, userId: job.userId, reason: BoardImportJobLogReason.MAX_DURATION, attempts: job.attempts },
				] as const;

				repo.findById.mockResolvedValueOnce(job);
				repo.failAttempt.mockResolvedValueOnce(true);

				return { job, logEntry };
			};

			it('should save the status failed and not run the import', async () => {
				const { job, logEntry } = setup();

				await service.process(job.id);

				expect(repo.failAttempt).toHaveBeenCalledWith(job.id, job.attempts, logEntry[1].reason);
				expect(runner.run).not.toHaveBeenCalled();
				expect(logger.warning).toHaveBeenCalledWith(...logEntry);
			});
		});

		describe('when the import runs longer than the maximum duration', () => {
			const setup = () => {
				jest.useFakeTimers();

				const job = boardImportJobFactory.build();
				const startedJob = boardImportJobFactory.build({
					id: job.id,
					status: BoardImportJobStatus.RUNNING,
					attempts: 1,
					startedAt: new Date(),
				});
				const maxDurationInMs = config.jobMaxDurationInMinutes * 60 * 1000;
				let signal: AbortSignal | undefined;

				repo.findById.mockResolvedValueOnce(job);
				repo.startAttempt.mockResolvedValueOnce(startedJob);
				runner.run.mockImplementationOnce((_job, abortSignal) => {
					signal = abortSignal;

					return new Promise<void>(() => {});
				});
				repo.failAttempt.mockResolvedValueOnce(true);

				const getSignal = (): AbortSignal | undefined => signal;

				return { job, startedJob, maxDurationInMs, getSignal };
			};

			it('should abort the import and save the status failed', async () => {
				const { job, startedJob, maxDurationInMs, getSignal } = setup();

				const result = service.process(job.id);
				await jest.advanceTimersByTimeAsync(maxDurationInMs);
				await result;

				expect(getSignal()?.aborted).toEqual(true);
				expect(repo.failAttempt).toHaveBeenCalledWith(
					startedJob.id,
					startedJob.attempts,
					BoardImportJobLogReason.MAX_DURATION
				);
			});
		});

		describe('when the import rejects on the last attempt', () => {
			const setup = () => {
				const job = boardImportJobFactory.build({
					status: BoardImportJobStatus.RUNNING,
					attempts: config.jobMaxAttempts - 1,
					startedAt: new Date(),
				});
				const startedJob = boardImportJobFactory.build({
					id: job.id,
					status: BoardImportJobStatus.RUNNING,
					attempts: config.jobMaxAttempts,
					startedAt: job.startedAt,
				});
				const logEntry = [
					'Board import job failed',
					{
						jobId: job.id,
						userId: startedJob.userId,
						reason: BoardImportJobLogReason.MAX_ATTEMPTS,
						attempts: config.jobMaxAttempts,
					},
				] as const;

				const causeLogEntry = [
					'Board import job attempt failed',
					{
						jobId: job.id,
						attempts: config.jobMaxAttempts,
						errorType: TypeError.name,
						errorCode: undefined,
						errorDetail: undefined,
						status: undefined,
					},
				] as const;

				repo.findById.mockResolvedValueOnce(job);
				repo.startAttempt.mockResolvedValueOnce(startedJob);
				runner.run.mockRejectedValueOnce(new TypeError('import failed for https://source.example'));
				repo.failAttempt.mockResolvedValueOnce(true);

				return { job, startedJob, logEntry, causeLogEntry };
			};

			it('should resolve and save the status failed', async () => {
				const { job, startedJob, logEntry } = setup();

				await service.process(job.id);

				expect(repo.failAttempt).toHaveBeenCalledWith(startedJob.id, startedJob.attempts, logEntry[1].reason);
				expect(logger.warning).toHaveBeenCalledWith(...logEntry);
			});

			it('should log the cause without the message of the error', async () => {
				const { job, causeLogEntry } = setup();

				await service.process(job.id);

				expect(logger.warning).toHaveBeenCalledWith(...causeLogEntry);
			});
		});

		describe('when the import rejects the job and the job has attempts left', () => {
			const setup = () => {
				const job = boardImportJobFactory.build();
				const startedJob = boardImportJobFactory.build({
					id: job.id,
					status: BoardImportJobStatus.RUNNING,
					attempts: 1,
					startedAt: new Date(),
				});
				const reason = BoardImportJobLogReason.BOARD_API_FORBIDDEN;
				const logEntry = [
					'Board import job failed',
					{ jobId: job.id, userId: startedJob.userId, reason, attempts: startedJob.attempts },
				] as const;

				repo.findById.mockResolvedValueOnce(job);
				repo.startAttempt.mockResolvedValueOnce(startedJob);
				runner.run.mockRejectedValueOnce(new BoardImportJobRejectedError(reason));
				repo.failAttempt.mockResolvedValueOnce(true);

				return { job, startedJob, logEntry };
			};

			it('should resolve and save the status failed with the reason', async () => {
				const { job, startedJob, logEntry } = setup();

				await service.process(job.id);

				expect(repo.failAttempt).toHaveBeenCalledWith(startedJob.id, startedJob.attempts, logEntry[1].reason);
				expect(logger.warning).toHaveBeenCalledWith(...logEntry);
			});
		});

		describe('when the import rejects and the job has attempts left', () => {
			const setup = () => {
				const job = boardImportJobFactory.build();
				const startedJob = boardImportJobFactory.build({
					id: job.id,
					status: BoardImportJobStatus.RUNNING,
					attempts: 1,
					startedAt: new Date(),
				});
				const error = new BoardImportSourceTemporaryError('request failed with ECONNRESET');
				const expectedError = new BoardImportJobAttemptFailedError(startedJob.attempts);
				const logEntry = [
					'Board import job attempt failed',
					{
						jobId: job.id,
						attempts: startedJob.attempts,
						errorType: BoardImportSourceTemporaryError.name,
						errorCode: undefined,
						errorDetail: error.detail,
						status: undefined,
					},
				] as const;

				repo.findById.mockResolvedValueOnce(job);
				repo.startAttempt.mockResolvedValueOnce(startedJob);
				runner.run.mockRejectedValueOnce(error);

				return { job, startedJob, expectedError, logEntry };
			};

			it('should reject with the number of attempts and store no end status', async () => {
				const { job, expectedError } = setup();

				await expect(service.process(job.id)).rejects.toEqual(expectedError);

				expect(repo.finishAttempt).not.toHaveBeenCalled();
				expect(repo.failAttempt).not.toHaveBeenCalled();
			});

			it('should log the cause without the message of the error', async () => {
				const { job, expectedError, logEntry } = setup();

				await expect(service.process(job.id)).rejects.toEqual(expectedError);

				expect(logger.warning).toHaveBeenCalledWith(...logEntry);
			});

			it('should count the attempt as retried and count no end status', async () => {
				const { job, startedJob, expectedError } = setup();

				await expect(service.process(job.id)).rejects.toEqual(expectedError);

				expect(metrics.countRetriedAttempt).toHaveBeenCalledWith(startedJob);
				expect(metrics.countFailedJob).not.toHaveBeenCalled();
			});

			it('should abort the signal', async () => {
				const { job, expectedError } = setup();

				await expect(service.process(job.id)).rejects.toEqual(expectedError);

				const signal = runner.run.mock.calls[0][1];
				expect(signal.aborted).toEqual(true);
			});
		});

		describe('when another worker stored the end status of the job first', () => {
			const setup = () => {
				const job = boardImportJobFactory.build();
				const startedJob = boardImportJobFactory.build({
					id: job.id,
					status: BoardImportJobStatus.RUNNING,
					attempts: 1,
					startedAt: new Date(),
				});
				const logEntry = [
					'Board import job end status not stored',
					{ jobId: job.id, reason: BoardImportJobLogReason.OUTDATED_ATTEMPT, attempts: startedJob.attempts },
				] as const;

				repo.findById.mockResolvedValueOnce(job);
				repo.startAttempt.mockResolvedValueOnce(startedJob);
				runner.run.mockResolvedValueOnce();
				repo.finishAttempt.mockResolvedValueOnce(false);

				return { job, logEntry };
			};

			it('should resolve and log that the end status was not stored', async () => {
				const { job, logEntry } = setup();

				await service.process(job.id);

				expect(logger.warning).toHaveBeenCalledWith(...logEntry);
				expect(logger.info).not.toHaveBeenCalledWith('Board import job finished', expect.anything());
			});

			it('should not count the job as finished', async () => {
				const { job } = setup();

				await service.process(job.id);

				expect(metrics.countFinishedJob).not.toHaveBeenCalled();
			});
		});

		describe('when another worker stored the end status before the worker sets the job to failed', () => {
			const setup = () => {
				const attempts = config.jobMaxAttempts;
				const job = boardImportJobFactory.build({
					status: BoardImportJobStatus.RUNNING,
					attempts,
					startedAt: new Date(),
				});
				const logEntry = [
					'Board import job end status not stored',
					{ jobId: job.id, reason: BoardImportJobLogReason.OUTDATED_ATTEMPT, attempts },
				] as const;

				repo.findById.mockResolvedValueOnce(job);
				repo.failAttempt.mockResolvedValueOnce(false);

				return { job, logEntry };
			};

			it('should resolve and log that the end status was not stored', async () => {
				const { job, logEntry } = setup();

				await service.process(job.id);

				expect(logger.warning).toHaveBeenCalledWith(...logEntry);
				expect(logger.warning).not.toHaveBeenCalledWith('Board import job failed', expect.anything());
			});

			it('should not count the job as failed', async () => {
				const { job } = setup();

				await service.process(job.id);

				expect(metrics.countFailedJob).not.toHaveBeenCalled();
			});
		});

		describe('when the stored job cannot be read', () => {
			const setup = () => {
				const { id } = boardImportJobFactory.build();
				const logEntry = [
					'Board import job failed',
					{ jobId: id, reason: BoardImportJobLogReason.JOB_UNREADABLE },
				] as const;

				repo.findById.mockRejectedValueOnce(new BoardImportJobUnreadableError(new TypeError()));
				repo.failIfOpen.mockResolvedValueOnce(true);

				return { id, logEntry };
			};

			it('should set the job to failed and resolve without an import', async () => {
				const { id, logEntry } = setup();

				await service.process(id);

				expect(repo.failIfOpen).toHaveBeenCalledWith(id);
				expect(repo.startAttempt).not.toHaveBeenCalled();
				expect(runner.run).not.toHaveBeenCalled();
				expect(logger.warning).toHaveBeenCalledWith(...logEntry);
			});

			it('should count the job as not readable', async () => {
				const { id } = setup();

				await service.process(id);

				expect(metrics.countUnreadableJob).toHaveBeenCalledTimes(1);
			});
		});

		describe('when the stored job cannot be read and has an end status', () => {
			const setup = () => {
				const { id } = boardImportJobFactory.build();
				const logEntry = [
					'Board import job skipped',
					{ jobId: id, reason: BoardImportJobLogReason.JOB_CLOSED },
				] as const;

				repo.findById.mockRejectedValueOnce(new BoardImportJobUnreadableError(new TypeError()));
				repo.failIfOpen.mockResolvedValueOnce(false);

				return { id, logEntry };
			};

			it('should resolve and log the skip', async () => {
				const { id, logEntry } = setup();

				await service.process(id);

				expect(repo.failIfOpen).toHaveBeenCalledWith(id);
				expect(runner.run).not.toHaveBeenCalled();
				expect(logger.warning).toHaveBeenCalledWith(...logEntry);
			});

			it('should not count the job as not readable', async () => {
				const { id } = setup();

				await service.process(id);

				expect(metrics.countUnreadableJob).not.toHaveBeenCalled();
			});
		});

		describe('when the job cannot be loaded for another reason', () => {
			const setup = () => {
				const { id } = boardImportJobFactory.build();
				const error = new Error('database not available');

				repo.findById.mockRejectedValueOnce(error);

				return { id, error };
			};

			it('should reject and not change the job', async () => {
				const { id, error } = setup();

				await expect(service.process(id)).rejects.toThrow(error);

				expect(repo.failIfOpen).not.toHaveBeenCalled();
			});
		});

		describe('when the job does not exist', () => {
			const setup = () => {
				const { id } = boardImportJobFactory.build();
				const logEntry = [
					'Board import job skipped',
					{ jobId: id, reason: BoardImportJobLogReason.JOB_NOT_FOUND },
				] as const;

				repo.findById.mockResolvedValueOnce(null);

				return { id, logEntry };
			};

			it('should resolve and do no work', async () => {
				const { id, logEntry } = setup();

				await service.process(id);

				expect(repo.finishAttempt).not.toHaveBeenCalled();
				expect(repo.failAttempt).not.toHaveBeenCalled();
				expect(runner.run).not.toHaveBeenCalled();
				expect(logger.warning).toHaveBeenCalledWith(...logEntry);
			});
		});

		describe.each([BoardImportJobStatus.FINISHED, BoardImportJobStatus.FAILED])(
			'when the job has the end status %s',
			(status) => {
				const setup = () => {
					const job = boardImportJobFactory.build({ status });
					const logEntry = [
						'Board import job skipped',
						{ jobId: job.id, reason: BoardImportJobLogReason.JOB_CLOSED },
					] as const;

					repo.findById.mockResolvedValueOnce(job);

					return { job, logEntry };
				};

				it('should resolve and do no work', async () => {
					const { job, logEntry } = setup();

					await service.process(job.id);

					expect(repo.finishAttempt).not.toHaveBeenCalled();
					expect(repo.failAttempt).not.toHaveBeenCalled();
					expect(runner.run).not.toHaveBeenCalled();
					expect(logger.warning).toHaveBeenCalledWith(...logEntry);
				});
			}
		);
	});
});
