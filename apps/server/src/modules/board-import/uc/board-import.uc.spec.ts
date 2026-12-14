import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { Page } from '@shared/domain/domainobject';
import { FeatureDisabledLoggableException } from '@shared/common/loggable-exception';
import { Test, type TestingModule } from '@nestjs/testing';
import { BOARD_IMPORT_PUBLIC_API_CONFIG_TOKEN, BoardImportPublicApiConfig } from '../board-import.config';
import { RuntimeConfigService } from '@infra/runtime-config';
import {
	BoardImportFileRejectedLoggableException,
	BoardImportFileTooLargeLoggableException,
	type BoardImportInput,
	BoardImportJobService,
	BoardImportJobStatus,
	BoardImportLinkInvalidLoggableException,
	BoardImportSourceDisabledLoggableException,
	BoardImportSourceService,
	BoardImportSourceUnknownLoggableException,
} from '../domain';
import { BoardImportJobLimitReachedLoggableException } from '../domain/error';
import { boardImportJobFactory } from '../testing';
import { BoardImportSourceResolver } from './board-import-source-resolver';
import { BoardImportUc } from './board-import.uc';

describe(BoardImportUc.name, () => {
	let module: TestingModule;
	let uc: BoardImportUc;
	let boardImportJobService: DeepMocked<BoardImportJobService>;
	let boardImportSourceService: DeepMocked<BoardImportSourceService>;
	let runtimeConfigService: DeepMocked<RuntimeConfigService>;
	let config: BoardImportPublicApiConfig;

	beforeAll(async () => {
		module = await Test.createTestingModule({
			providers: [
				BoardImportUc,
				BoardImportSourceResolver,
				{
					provide: BoardImportJobService,
					useValue: createMock<BoardImportJobService>(),
				},
				{
					provide: BoardImportSourceService,
					useValue: createMock<BoardImportSourceService>(),
				},
				{
					provide: RuntimeConfigService,
					useValue: createMock<RuntimeConfigService>(),
				},
				{
					provide: BOARD_IMPORT_PUBLIC_API_CONFIG_TOKEN,
					useValue: new BoardImportPublicApiConfig(),
				},
			],
		}).compile();

		uc = module.get(BoardImportUc);
		boardImportJobService = module.get(BoardImportJobService);
		boardImportSourceService = module.get(BoardImportSourceService);
		runtimeConfigService = module.get(RuntimeConfigService);
		config = module.get(BOARD_IMPORT_PUBLIC_API_CONFIG_TOKEN);
	});

	afterAll(async () => {
		await module.close();
	});

	afterEach(() => {
		jest.resetAllMocks();
	});

	describe('startImport', () => {
		const setupLinkJob = () => {
			const link = 'https://source.example/board/1';
			const job = boardImportJobFactory.build({ source: { type: 'test-source', link } });
			const input: BoardImportInput = { link };

			return { job, input };
		};

		const setupFileJob = () => {
			const sourceType = 'file-source';
			const content = '{"title":"Test board"}';
			const job = boardImportJobFactory.build({ source: { type: sourceType, link: undefined, content } });
			const input: BoardImportInput = { sourceType, content };

			return { job, input };
		};

		describe('when the feature is disabled', () => {
			const setup = () => {
				const { job, input } = setupLinkJob();
				config.featureBoardImportEnabled = false;

				return { job, input };
			};

			it('should throw a feature disabled exception', async () => {
				const { job, input } = setup();

				await expect(uc.startImport(job.userId, input, job.target)).rejects.toThrow(FeatureDisabledLoggableException);
			});

			it('should not check the link, read the switch or create a job', async () => {
				const { job, input } = setup();

				await expect(uc.startImport(job.userId, input, job.target)).rejects.toThrow();

				expect(boardImportSourceService.resolveSource).not.toHaveBeenCalled();
				expect(boardImportSourceService.resolveFileSource).not.toHaveBeenCalled();
				expect(runtimeConfigService.getBoolean).not.toHaveBeenCalled();
				expect(boardImportJobService.create).not.toHaveBeenCalled();
			});
		});

		describe('when the user has reached the job limit', () => {
			const setup = () => {
				const { job, input } = setupFileJob();
				const error = new BoardImportJobLimitReachedLoggableException(job.userId);
				config.featureBoardImportEnabled = true;

				boardImportJobService.checkOpenJobLimit.mockRejectedValueOnce(error);

				return { job, input, error };
			};

			it('should pass the error', async () => {
				const { job, input, error } = setup();

				await expect(uc.startImport(job.userId, input, job.target)).rejects.toBe(error);

				expect(boardImportJobService.checkOpenJobLimit).toHaveBeenCalledWith(job.userId);
			});

			it('should not read the switch, parse the file or create a job', async () => {
				const { job, input } = setup();

				await expect(uc.startImport(job.userId, input, job.target)).rejects.toThrow();

				expect(runtimeConfigService.getBoolean).not.toHaveBeenCalled();
				expect(boardImportSourceService.resolveFileSource).not.toHaveBeenCalled();
				expect(boardImportJobService.create).not.toHaveBeenCalled();
			});
		});

		describe.each([BoardImportLinkInvalidLoggableException, BoardImportSourceUnknownLoggableException])(
			'when the check of the link throws %p',
			(Exception) => {
				const setup = () => {
					const { job, input } = setupLinkJob();
					const error = new Exception();
					config.featureBoardImportEnabled = true;

					boardImportSourceService.resolveSource.mockImplementationOnce(() => {
						throw error;
					});

					return { job, input, error };
				};

				it('should throw the same exception', async () => {
					const { job, input, error } = setup();

					await expect(uc.startImport(job.userId, input, job.target)).rejects.toBe(error);
				});

				it('should not read the switch or create a job', async () => {
					const { job, input } = setup();

					await expect(uc.startImport(job.userId, input, job.target)).rejects.toThrow();

					expect(runtimeConfigService.getBoolean).not.toHaveBeenCalled();
					expect(boardImportJobService.create).not.toHaveBeenCalled();
				});
			}
		);

		describe('when the source is switched off', () => {
			const setup = () => {
				const { job, input } = setupLinkJob();
				config.featureBoardImportEnabled = true;

				boardImportSourceService.resolveSource.mockReturnValueOnce(job.source);
				runtimeConfigService.getBoolean.mockResolvedValueOnce(false);

				return { job, input };
			};

			it('should throw a source disabled exception', async () => {
				const { job, input } = setup();

				await expect(uc.startImport(job.userId, input, job.target)).rejects.toThrow(
					BoardImportSourceDisabledLoggableException
				);
			});

			it('should not create a job', async () => {
				const { job, input } = setup();

				await expect(uc.startImport(job.userId, input, job.target)).rejects.toThrow();

				expect(boardImportJobService.create).not.toHaveBeenCalled();
			});
		});

		describe('when the switch cannot be read', () => {
			const setup = () => {
				const { job, input } = setupLinkJob();
				const error = new Error('database not available');
				config.featureBoardImportEnabled = true;

				boardImportSourceService.resolveSource.mockReturnValueOnce(job.source);
				runtimeConfigService.getBoolean.mockRejectedValueOnce(error);

				return { job, input, error };
			};

			it('should throw the error and not create a job', async () => {
				const { job, input, error } = setup();

				await expect(uc.startImport(job.userId, input, job.target)).rejects.toBe(error);

				expect(boardImportJobService.create).not.toHaveBeenCalled();
			});
		});

		describe('when the source is switched on', () => {
			const setup = () => {
				const { job, input } = setupLinkJob();
				const switchKey = 'TEST_SOURCE_ENABLED';
				config.featureBoardImportEnabled = true;

				boardImportSourceService.resolveSource.mockReturnValueOnce(job.source);
				boardImportSourceService.getSwitchKey.mockReturnValueOnce(switchKey);
				runtimeConfigService.getBoolean.mockResolvedValueOnce(true);
				boardImportJobService.create.mockResolvedValueOnce(job);

				return { job, input, switchKey };
			};

			it('should check the link', async () => {
				const { job, input } = setup();

				await uc.startImport(job.userId, input, job.target);

				expect(boardImportSourceService.resolveSource).toHaveBeenCalledWith(job.source.link);
			});

			it('should read the switch of the source', async () => {
				const { job, input, switchKey } = setup();

				await uc.startImport(job.userId, input, job.target);

				expect(boardImportSourceService.getSwitchKey).toHaveBeenCalledWith(job.source.type);
				expect(runtimeConfigService.getBoolean).toHaveBeenCalledWith(switchKey);
			});

			it('should create the job for the user, the source and the target', async () => {
				const { job, input } = setup();

				await uc.startImport(job.userId, input, job.target);

				expect(boardImportJobService.create).toHaveBeenCalledWith(job.userId, job.source, job.target);
			});

			it('should return the job', async () => {
				const { job, input } = setup();

				const result = await uc.startImport(job.userId, input, job.target);

				expect(result).toBe(job);
			});
		});

		describe('when the input is an export file and the source is switched on', () => {
			const setup = () => {
				const { job, input } = setupFileJob();
				const switchKey = 'FILE_SOURCE_ENABLED';
				config.featureBoardImportEnabled = true;

				boardImportSourceService.resolveFileSource.mockReturnValueOnce(job.source);
				boardImportSourceService.getSwitchKey.mockReturnValueOnce(switchKey);
				runtimeConfigService.getBoolean.mockResolvedValueOnce(true);
				boardImportJobService.create.mockResolvedValueOnce(job);

				return { job, input, switchKey };
			};

			it('should check the content of the file for the source type', async () => {
				const { job, input } = setup();

				await uc.startImport(job.userId, input, job.target);

				expect(boardImportSourceService.resolveFileSource).toHaveBeenCalledWith(job.source.type, job.source.content);
				expect(boardImportSourceService.resolveSource).not.toHaveBeenCalled();
			});

			it('should read the switch of the source', async () => {
				const { job, input, switchKey } = setup();

				await uc.startImport(job.userId, input, job.target);

				expect(boardImportSourceService.getSwitchKey).toHaveBeenCalledWith(job.source.type);
				expect(runtimeConfigService.getBoolean).toHaveBeenCalledWith(switchKey);
			});

			it('should create the job for the user, the source and the target', async () => {
				const { job, input } = setup();

				await uc.startImport(job.userId, input, job.target);

				expect(boardImportJobService.create).toHaveBeenCalledWith(job.userId, job.source, job.target);
			});

			it('should return the job', async () => {
				const { job, input } = setup();

				const result = await uc.startImport(job.userId, input, job.target);

				expect(result).toBe(job);
			});
		});

		describe('when the input is an export file and the source is switched off', () => {
			const setup = () => {
				const { job, input } = setupFileJob();
				config.featureBoardImportEnabled = true;

				runtimeConfigService.getBoolean.mockResolvedValueOnce(false);

				return { job, input };
			};

			it('should throw a source disabled exception and not create a job', async () => {
				const { job, input } = setup();

				await expect(uc.startImport(job.userId, input, job.target)).rejects.toThrow(
					BoardImportSourceDisabledLoggableException
				);

				expect(boardImportJobService.create).not.toHaveBeenCalled();
			});

			it('should not check the content of the file', async () => {
				const { job, input } = setup();

				await expect(uc.startImport(job.userId, input, job.target)).rejects.toThrow();

				expect(boardImportSourceService.resolveFileSource).not.toHaveBeenCalled();
			});
		});

		describe.each([
			new BoardImportSourceUnknownLoggableException(),
			new BoardImportFileTooLargeLoggableException('file-source', 1),
			new BoardImportFileRejectedLoggableException({
				type: 'TEST_FILE_REJECTED',
				title: 'Test File Rejected',
				defaultMessage: 'The file is not an export.',
			}),
		])('when the check of the file throws %p', (error) => {
			const setup = () => {
				const { job, input } = setupFileJob();
				config.featureBoardImportEnabled = true;

				runtimeConfigService.getBoolean.mockResolvedValueOnce(true);
				boardImportSourceService.resolveFileSource.mockImplementationOnce(() => {
					throw error;
				});

				return { job, input };
			};

			it('should throw the same exception', async () => {
				const { job, input } = setup();

				await expect(uc.startImport(job.userId, input, job.target)).rejects.toBe(error);
			});

			it('should not create a job', async () => {
				const { job, input } = setup();

				await expect(uc.startImport(job.userId, input, job.target)).rejects.toThrow();

				expect(boardImportJobService.create).not.toHaveBeenCalled();
			});
		});

		describe('when two imports start one after the other', () => {
			const setup = () => {
				const { job, input } = setupLinkJob();
				config.featureBoardImportEnabled = true;

				boardImportSourceService.resolveSource.mockReturnValueOnce(job.source).mockReturnValueOnce(job.source);
				runtimeConfigService.getBoolean.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
				boardImportJobService.create.mockResolvedValueOnce(job);

				return { job, input };
			};

			it('should read the switch for each start', async () => {
				const { job, input } = setup();

				await uc.startImport(job.userId, input, job.target);
				await expect(uc.startImport(job.userId, input, job.target)).rejects.toThrow(
					BoardImportSourceDisabledLoggableException
				);

				expect(runtimeConfigService.getBoolean).toHaveBeenCalledTimes(2);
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
