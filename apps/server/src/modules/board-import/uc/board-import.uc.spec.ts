import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { FeatureDisabledLoggableException } from '@shared/common/loggable-exception';
import { Page } from '@shared/domain/domainobject';
import {
	type BoardImportInput,
	BoardImportJobService,
	BoardImportJobStatus,
	BoardImportSourceDisabledLoggableException,
} from '../domain';
import { BoardImportJobLimitReachedLoggableException } from '../domain/error';
import { boardImportJobFactory } from '../testing';
import { BoardImportSourceResolver } from './board-import-source-resolver';
import { BoardImportUc } from './board-import.uc';

describe(BoardImportUc.name, () => {
	let module: TestingModule;
	let uc: BoardImportUc;
	let boardImportJobService: DeepMocked<BoardImportJobService>;
	let boardImportSourceResolver: DeepMocked<BoardImportSourceResolver>;

	beforeAll(async () => {
		module = await Test.createTestingModule({
			providers: [
				BoardImportUc,
				{ provide: BoardImportJobService, useValue: createMock<BoardImportJobService>() },
				{ provide: BoardImportSourceResolver, useValue: createMock<BoardImportSourceResolver>() },
			],
		}).compile();

		uc = module.get(BoardImportUc);
		boardImportJobService = module.get(BoardImportJobService);
		boardImportSourceResolver = module.get(BoardImportSourceResolver);
	});

	afterAll(async () => {
		await module.close();
	});

	afterEach(() => {
		jest.resetAllMocks();
	});

	describe('startImport', () => {
		const setupJob = () => {
			const job = boardImportJobFactory.build();
			const input: BoardImportInput = { link: 'https://source.example/board/1' };

			return { job, input };
		};

		describe('when the feature is disabled', () => {
			const setup = () => {
				const { job, input } = setupJob();
				const error = new FeatureDisabledLoggableException('FEATURE_BOARD_IMPORT_ENABLED');

				boardImportSourceResolver.checkFeatureEnabled.mockImplementationOnce(() => {
					throw error;
				});

				return { job, input, error };
			};

			it('should pass the error and not check the limit, resolve the source or create a job', async () => {
				const { job, input, error } = setup();

				await expect(uc.startImport(job.userId, input, job.target)).rejects.toBe(error);

				expect(boardImportJobService.checkOpenJobLimit).not.toHaveBeenCalled();
				expect(boardImportSourceResolver.resolveEnabledSource).not.toHaveBeenCalled();
				expect(boardImportJobService.create).not.toHaveBeenCalled();
			});
		});

		describe('when the user has reached the job limit', () => {
			const setup = () => {
				const { job, input } = setupJob();
				const error = new BoardImportJobLimitReachedLoggableException(job.userId);

				boardImportJobService.checkOpenJobLimit.mockRejectedValueOnce(error);

				return { job, input, error };
			};

			it('should pass the error and not resolve the source or create a job', async () => {
				const { job, input, error } = setup();

				await expect(uc.startImport(job.userId, input, job.target)).rejects.toBe(error);

				expect(boardImportJobService.checkOpenJobLimit).toHaveBeenCalledWith(job.userId);
				expect(boardImportSourceResolver.resolveEnabledSource).not.toHaveBeenCalled();
				expect(boardImportJobService.create).not.toHaveBeenCalled();
			});
		});

		describe('when the source is not resolved', () => {
			const setup = () => {
				const { job, input } = setupJob();
				const error = new BoardImportSourceDisabledLoggableException(job.source.type);

				boardImportSourceResolver.resolveEnabledSource.mockRejectedValueOnce(error);

				return { job, input, error };
			};

			it('should pass the error and not create a job', async () => {
				const { job, input, error } = setup();

				await expect(uc.startImport(job.userId, input, job.target)).rejects.toBe(error);

				expect(boardImportJobService.create).not.toHaveBeenCalled();
			});
		});

		describe('when the source is resolved', () => {
			const setup = () => {
				const { job, input } = setupJob();

				boardImportSourceResolver.resolveEnabledSource.mockResolvedValueOnce(job.source);
				boardImportJobService.create.mockResolvedValueOnce(job);

				return { job, input };
			};

			it('should create the job for the user, the source of the input and the target', async () => {
				const { job, input } = setup();

				await uc.startImport(job.userId, input, job.target);

				expect(boardImportSourceResolver.resolveEnabledSource).toHaveBeenCalledWith(input);
				expect(boardImportJobService.create).toHaveBeenCalledWith(job.userId, job.source, job.target);
			});

			it('should return the job', async () => {
				const { job, input } = setup();

				const result = await uc.startImport(job.userId, input, job.target);

				expect(result).toBe(job);
			});
		});
	});

	describe('getJob', () => {
		describe('when the job belongs to the user', () => {
			const setup = () => {
				const job = boardImportJobFactory.build();

				boardImportJobService.findById.mockResolvedValueOnce(job);

				return { job };
			};

			it('should return the job', async () => {
				const { job } = setup();

				const result = await uc.getJob(job.userId, job.id);

				expect(boardImportJobService.findById).toHaveBeenCalledWith(job.id);
				expect(result).toBe(job);
			});
		});

		describe('when the job belongs to another user', () => {
			const setup = () => {
				const job = boardImportJobFactory.build();
				const { userId: otherUserId } = boardImportJobFactory.build();

				boardImportJobService.findById.mockResolvedValueOnce(job);

				return { job, otherUserId };
			};

			it('should throw a not found exception', async () => {
				const { job, otherUserId } = setup();

				await expect(uc.getJob(otherUserId, job.id)).rejects.toThrow(NotFoundException);
			});
		});

		describe('when the job does not exist', () => {
			const setup = () => {
				const job = boardImportJobFactory.build();

				boardImportJobService.findById.mockResolvedValueOnce(null);

				return { job };
			};

			it('should throw a not found exception', async () => {
				const { job } = setup();

				await expect(uc.getJob(job.userId, job.id)).rejects.toThrow(NotFoundException);
			});
		});
	});

	describe('getJobs', () => {
		describe('when the user has jobs for the target', () => {
			const setup = () => {
				const job = boardImportJobFactory.build();

				const pagination = { skip: 1, limit: 2 };
				const page = new Page([job], 5);

				boardImportJobService.findByUserAndTarget.mockResolvedValueOnce(page);

				return { job, pagination, page };
			};

			it('should return the page of jobs of the user for the target', async () => {
				const { job, pagination, page } = setup();

				const result = await uc.getJobs(job.userId, job.target, pagination);

				expect(boardImportJobService.findByUserAndTarget).toHaveBeenCalledWith(job.userId, job.target, pagination);
				expect(result).toEqual(page);
			});
		});
	});

	describe('hideJob', () => {
		describe('when the service hides the job of the user', () => {
			const setup = () => {
				const job = boardImportJobFactory.build({ status: BoardImportJobStatus.FAILED });

				boardImportJobService.findById.mockResolvedValueOnce(job);
				boardImportJobService.hideIfFailedOrOverdue.mockResolvedValueOnce(true);

				return { job };
			};

			it('should hide the job', async () => {
				const { job } = setup();

				await uc.hideJob(job.userId, job.id);

				expect(boardImportJobService.hideIfFailedOrOverdue).toHaveBeenCalledWith(job.id);
			});
		});

		describe('when the job belongs to another user', () => {
			const setup = () => {
				const job = boardImportJobFactory.build({ status: BoardImportJobStatus.FAILED });
				const { userId: otherUserId } = boardImportJobFactory.build();

				boardImportJobService.findById.mockResolvedValueOnce(job);

				return { job, otherUserId };
			};

			it('should throw a not found exception and not hide the job', async () => {
				const { job, otherUserId } = setup();

				await expect(uc.hideJob(otherUserId, job.id)).rejects.toThrow(NotFoundException);

				expect(boardImportJobService.hideIfFailedOrOverdue).not.toHaveBeenCalled();
			});
		});

		describe('when the job does not exist', () => {
			const setup = () => {
				const job = boardImportJobFactory.build();

				boardImportJobService.findById.mockResolvedValueOnce(null);

				return { job };
			};

			it('should throw a not found exception', async () => {
				const { job } = setup();

				await expect(uc.hideJob(job.userId, job.id)).rejects.toThrow(NotFoundException);
			});
		});

		describe('when the service does not hide the job of the user', () => {
			const setup = () => {
				const job = boardImportJobFactory.build({ status: BoardImportJobStatus.RUNNING });

				boardImportJobService.findById.mockResolvedValueOnce(job);
				boardImportJobService.hideIfFailedOrOverdue.mockResolvedValueOnce(false);

				return { job };
			};

			it('should throw a conflict exception', async () => {
				const { job } = setup();

				await expect(uc.hideJob(job.userId, job.id)).rejects.toThrow(ConflictException);
			});
		});
	});
});
