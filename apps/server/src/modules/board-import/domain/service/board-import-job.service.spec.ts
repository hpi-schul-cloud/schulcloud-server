import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { Logger } from '@infra/logger';
import { Test, type TestingModule } from '@nestjs/testing';
import { Page } from '@shared/domain/domainobject';
import { BoardImportJobProducer } from '../../amqp';
import { BOARD_IMPORT_CONFIG_TOKEN, BoardImportConfig } from '../../board-import.config';
import { BoardImportJobMetricsService } from '../../metrics';
import { boardImportJobFactory } from '../../testing';
import { type BoardImportJob } from '../do';
import { BoardImportJobLimitReachedLoggableException, BoardImportJobUnreadableError } from '../error';
import { BOARD_IMPORT_JOB_REPO, type BoardImportJobRepo } from '../interface';
import { BoardImportJobLogReason, BoardImportJobStatus } from '../type';
import { BoardImportJobService } from './board-import-job.service';

describe(BoardImportJobService.name, () => {
	let module: TestingModule;
	let service: BoardImportJobService;
	let repo: DeepMocked<BoardImportJobRepo>;
	let producer: DeepMocked<BoardImportJobProducer>;
	let metrics: DeepMocked<BoardImportJobMetricsService>;
	let logger: DeepMocked<Logger>;
	let config: BoardImportConfig;

	beforeAll(async () => {
		module = await Test.createTestingModule({
			providers: [
				BoardImportJobService,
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
					provide: BoardImportJobProducer,
					useValue: createMock<BoardImportJobProducer>(),
				},
				{
					provide: Logger,
					useValue: createMock<Logger>(),
				},
			],
		}).compile();

		service = module.get(BoardImportJobService);
		repo = module.get(BOARD_IMPORT_JOB_REPO);
		producer = module.get(BoardImportJobProducer);
		metrics = module.get(BoardImportJobMetricsService);
		logger = module.get(Logger);
		config = module.get(BOARD_IMPORT_CONFIG_TOKEN);
	});

	afterAll(async () => {
		await module.close();
	});

	afterEach(() => {
		jest.resetAllMocks();
		jest.useRealTimers();
	});

	describe('checkOpenJobLimit', () => {
		describe('when the user has as many open jobs as the limit permits', () => {
			const setup = () => {
				const now = new Date('2026-01-01T12:00:00.000Z');
				jest.useFakeTimers({ now });

				const { userId } = boardImportJobFactory.build();
				const createdAfter = new Date(now.getTime() - config.openJobMaxAgeInHours * 60 * 60 * 1000);

				repo.countOpenByUser.mockResolvedValueOnce(config.maxOpenJobsPerUser);

				return { userId, createdAfter };
			};

			it('should throw a job limit reached exception', async () => {
				const { userId } = setup();

				await expect(service.checkOpenJobLimit(userId)).rejects.toThrow(BoardImportJobLimitReachedLoggableException);
			});

			it('should count only the open jobs of the user that are younger than the maximum age', async () => {
				const { userId, createdAfter } = setup();

				await expect(service.checkOpenJobLimit(userId)).rejects.toThrow();

				expect(repo.countOpenByUser).toHaveBeenCalledWith(userId, createdAfter);
			});
		});

		describe('when the user has one open job less than the limit permits', () => {
			const setup = () => {
				const { userId } = boardImportJobFactory.build();

				repo.countOpenByUser.mockResolvedValueOnce(config.maxOpenJobsPerUser - 1);

				return { userId };
			};

			it('should resolve', async () => {
				const { userId } = setup();

				await expect(service.checkOpenJobLimit(userId)).resolves.toBeUndefined();
			});
		});
	});

	describe('create', () => {
		describe('when save resolves', () => {
			const setup = () => {
				const now = new Date('2026-01-01T00:00:00.000Z');
				jest.useFakeTimers({ now });

				const { userId, source, target } = boardImportJobFactory.build();
				const status = BoardImportJobStatus.WAITING;
				const expiresAt = new Date(now.getTime() + config.jobRetentionInDays * 24 * 60 * 60 * 1000);
				const attempts = 0;

				repo.save.mockImplementationOnce((job: BoardImportJob) => Promise.resolve(job));

				return { userId, source, target, status, expiresAt, attempts, now };
			};

			it('should save a waiting job that expires after the retention time', async () => {
				const { userId, source, target, status, expiresAt, attempts, now } = setup();

				const job = await service.create(userId, source, target);

				expect(repo.save).toHaveBeenCalledWith(job);
				expect(job.getProps()).toEqual({
					id: expect.any(String),
					userId,
					source,
					target,
					status,
					expiresAt,
					attempts,
					createdAt: now,
					checkpoints: [],
				});
			});

			it('should publish the id of the job with its expiry date', async () => {
				const { userId, source, target } = setup();

				const job = await service.create(userId, source, target);

				expect(producer.publishJob).toHaveBeenCalledWith({ jobId: job.id }, job.expiresAt);
			});

			it('should count the created job', async () => {
				const { userId, source, target } = setup();

				const job = await service.create(userId, source, target);

				expect(metrics.countCreatedJob).toHaveBeenCalledWith(job);
				expect(metrics.countNotPublishedJob).not.toHaveBeenCalled();
			});
		});

		describe('when save rejects', () => {
			const setup = () => {
				const { userId, source, target } = boardImportJobFactory.build();
				const error = new Error('save failed');

				repo.save.mockRejectedValueOnce(error);

				return { userId, source, target, error };
			};

			it('should pass the error', async () => {
				const { userId, source, target, error } = setup();

				await expect(service.create(userId, source, target)).rejects.toThrow(error);
			});

			it('should not publish a message', async () => {
				const { userId, source, target, error } = setup();

				await expect(service.create(userId, source, target)).rejects.toThrow(error);

				expect(producer.publishJob).not.toHaveBeenCalled();
			});
		});

		describe('when publishJob rejects and the job is still waiting', () => {
			const setup = () => {
				const { userId, source, target } = boardImportJobFactory.build();
				const error = new Error('publish failed');

				repo.save.mockImplementationOnce((job: BoardImportJob) => Promise.resolve(job));
				producer.publishJob.mockRejectedValueOnce(error);
				repo.failIfWaiting.mockResolvedValueOnce(true);

				return { userId, source, target, error };
			};

			it('should set the job to failed and pass the error', async () => {
				const { userId, source, target, error } = setup();

				await expect(service.create(userId, source, target)).rejects.toThrow(error);

				expect(repo.failIfWaiting).toHaveBeenCalledWith(expect.any(String));
				expect(repo.findById).not.toHaveBeenCalled();
			});

			it('should count the job as not published', async () => {
				const { userId, source, target, error } = setup();

				await expect(service.create(userId, source, target)).rejects.toThrow(error);

				expect(metrics.countNotPublishedJob).toHaveBeenCalledWith(repo.save.mock.calls[0][0]);
			});
		});

		describe('when publishJob rejects but a worker took the job', () => {
			const setup = () => {
				const { userId, source, target } = boardImportJobFactory.build();
				const startedJob = boardImportJobFactory.build({ status: BoardImportJobStatus.RUNNING, attempts: 1 });

				repo.save.mockImplementationOnce((job: BoardImportJob) => Promise.resolve(job));
				producer.publishJob.mockRejectedValueOnce(new Error('publish failed'));
				repo.failIfWaiting.mockResolvedValueOnce(false);
				repo.findById.mockResolvedValueOnce(startedJob);

				return { userId, source, target, startedJob };
			};

			it('should return the started job', async () => {
				const { userId, source, target, startedJob } = setup();

				const result = await service.create(userId, source, target);

				expect(result).toBe(startedJob);
			});

			it('should not count the job as not published', async () => {
				const { userId, source, target } = setup();

				await service.create(userId, source, target);

				expect(metrics.countNotPublishedJob).not.toHaveBeenCalled();
			});
		});

		describe('when publishJob rejects and the job is not found again', () => {
			const setup = () => {
				const { userId, source, target } = boardImportJobFactory.build();
				const error = new Error('publish failed');

				repo.save.mockImplementationOnce((job: BoardImportJob) => Promise.resolve(job));
				producer.publishJob.mockRejectedValueOnce(error);
				repo.failIfWaiting.mockResolvedValueOnce(false);
				repo.findById.mockResolvedValueOnce(null);

				return { userId, source, target, error };
			};

			it('should pass the error', async () => {
				const { userId, source, target, error } = setup();

				await expect(service.create(userId, source, target)).rejects.toThrow(error);
			});
		});

		describe('when publishJob rejects and the job cannot be set to failed', () => {
			const setup = () => {
				const { userId, source, target } = boardImportJobFactory.build();
				const error = new Error('publish failed');

				repo.save.mockImplementationOnce((job: BoardImportJob) => Promise.resolve(job));
				producer.publishJob.mockRejectedValueOnce(error);
				repo.failIfWaiting.mockRejectedValueOnce(new Error('database failed'));

				return { userId, source, target, error };
			};

			it('should pass the publish error', async () => {
				const { userId, source, target, error } = setup();

				await expect(service.create(userId, source, target)).rejects.toThrow(error);
			});

			it('should log the second error', async () => {
				const { userId, source, target, error } = setup();

				await expect(service.create(userId, source, target)).rejects.toThrow(error);

				expect(logger.warning).toHaveBeenCalledWith(
					'Board import job not failed after a publish error',
					expect.objectContaining({ jobId: repo.save.mock.calls[0][0].id })
				);
			});
		});
	});

	describe('findById', () => {
		describe('when findById resolves', () => {
			const setup = () => {
				const job = boardImportJobFactory.build();

				repo.findById.mockResolvedValueOnce(job);

				return { job };
			};

			it('should return the job', async () => {
				const { job } = setup();

				const result = await service.findById(job.id);

				expect(repo.findById).toHaveBeenCalledWith(job.id);
				expect(result).toBe(job);
			});
		});

		describe('when the stored job is not readable', () => {
			const setup = () => {
				const job = boardImportJobFactory.build();

				repo.findById.mockRejectedValueOnce(new BoardImportJobUnreadableError(new Error('not readable')));

				return { job };
			};

			it('should return null', async () => {
				const { job } = setup();

				const result = await service.findById(job.id);

				expect(result).toBeNull();
			});
		});

		describe('when findById rejects with another error', () => {
			const setup = () => {
				const job = boardImportJobFactory.build();
				const error = new Error('database failed');

				repo.findById.mockRejectedValueOnce(error);

				return { job, error };
			};

			it('should pass the error', async () => {
				const { job, error } = setup();

				await expect(service.findById(job.id)).rejects.toThrow(error);
			});
		});
	});

	describe('findByUserAndTarget', () => {
		describe('when the repo returns jobs', () => {
			const setup = () => {
				const job = boardImportJobFactory.build();

				const pagination = { skip: 1, limit: 2 };
				const page = new Page([job], 5);

				repo.findByUserAndTarget.mockResolvedValueOnce(page);

				return { job, pagination, page };
			};

			it('should return the page of jobs', async () => {
				const { job, pagination, page } = setup();

				const result = await service.findByUserAndTarget(job.userId, job.target, pagination);

				expect(repo.findByUserAndTarget).toHaveBeenCalledWith(job.userId, job.target, pagination);
				expect(result).toEqual(page);
			});
		});
	});

	describe('hideIfFailedOrOverdue', () => {
		describe('when the repo hides the job', () => {
			const setup = () => {
				const now = new Date('2026-01-01T12:00:00.000Z');
				jest.useFakeTimers({ now });

				const job = boardImportJobFactory.build({ status: BoardImportJobStatus.RUNNING });
				const createdBefore = new Date(now.getTime() - config.openJobMaxAgeInHours * 60 * 60 * 1000);
				const startedBefore = new Date(now.getTime() - config.jobMaxDurationInMinutes * 60 * 1000);

				repo.failIfOverdue.mockResolvedValueOnce(true);
				repo.hideIfFailed.mockResolvedValueOnce(true);

				return { job, createdBefore, startedBefore };
			};

			it('should fail the job if it is overdue before it hides it', async () => {
				const { job, createdBefore, startedBefore } = setup();

				await service.hideIfFailedOrOverdue(job);

				expect(repo.failIfOverdue).toHaveBeenCalledWith(job.id, createdBefore, startedBefore);
				expect(repo.failIfOverdue.mock.invocationCallOrder[0]).toBeLessThan(
					repo.hideIfFailed.mock.invocationCallOrder[0]
				);
			});

			it('should hide the job and return true', async () => {
				const { job } = setup();

				const result = await service.hideIfFailedOrOverdue(job);

				expect(repo.hideIfFailed).toHaveBeenCalledWith(job.id);
				expect(result).toEqual(true);
			});

			it('should count and log the job that it failed', async () => {
				const { job } = setup();

				await service.hideIfFailedOrOverdue(job);

				expect(metrics.countFailedJob).toHaveBeenCalledWith(BoardImportJobLogReason.MAX_DURATION, job);
				expect(logger.warning).toHaveBeenCalledWith(
					'Board import job failed',
					expect.objectContaining({ jobId: job.id, reason: BoardImportJobLogReason.MAX_DURATION })
				);
			});
		});

		describe('when the repo does not hide the job', () => {
			const setup = () => {
				const job = boardImportJobFactory.build({ status: BoardImportJobStatus.FINISHED });

				repo.failIfOverdue.mockResolvedValueOnce(false);
				repo.hideIfFailed.mockResolvedValueOnce(false);

				return { job };
			};

			it('should return false', async () => {
				const { job } = setup();

				const result = await service.hideIfFailedOrOverdue(job);

				expect(result).toEqual(false);
			});

			it('should not count or log a failed job', async () => {
				const { job } = setup();

				await service.hideIfFailedOrOverdue(job);

				expect(metrics.countFailedJob).not.toHaveBeenCalled();
				expect(logger.warning).not.toHaveBeenCalled();
			});
		});
	});
});
