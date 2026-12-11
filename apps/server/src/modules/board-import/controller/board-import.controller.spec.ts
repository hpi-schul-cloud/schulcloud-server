import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { ObjectId } from '@mikro-orm/mongodb';
import { BadRequestException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { Page } from '@shared/domain/domainobject';
import { currentUserFactory } from '@testing/factory/currentuser.factory';
import { boardImportJobFactory, boardPlanFactory } from '../testing';
import { BoardImportUc } from '../uc';
import { BoardImportController } from './board-import.controller';

describe(BoardImportController.name, () => {
	let module: TestingModule;
	let controller: BoardImportController;
	let boardImportUc: DeepMocked<BoardImportUc>;

	beforeAll(async () => {
		module = await Test.createTestingModule({
			controllers: [BoardImportController],
			providers: [
				{
					provide: BoardImportUc,
					useValue: createMock<BoardImportUc>(),
				},
			],
		}).compile();

		controller = module.get(BoardImportController);
		boardImportUc = module.get(BoardImportUc);
	});

	afterAll(async () => {
		await module.close();
	});

	afterEach(() => {
		jest.resetAllMocks();
	});

	describe('startImport', () => {
		describe('when the body has a link', () => {
			const setup = () => {
				const currentUser = currentUserFactory.build();
				const link = 'https://source.example/board/1';
				const job = boardImportJobFactory.build({
					userId: currentUser.userId,
					source: { type: 'test-source', link },
				});
				const bodyParams = { link, targetType: job.target.type, targetId: job.target.id };
				boardImportUc.startImport.mockResolvedValueOnce(job);

				return { currentUser, job, link, bodyParams };
			};

			it('should start the import for the current user, the link and the target', async () => {
				const { currentUser, job, link, bodyParams } = setup();

				await controller.startImport(bodyParams, currentUser);

				expect(boardImportUc.startImport).toHaveBeenCalledWith(currentUser.userId, { link }, job.target);
			});

			it('should return the job', async () => {
				const { currentUser, bodyParams, job } = setup();

				const response = await controller.startImport(bodyParams, currentUser);

				expect(response).toEqual({
					id: job.id,
					status: job.status,
					sourceType: job.source.type,
					createdAt: job.createdAt,
					expiresAt: job.expiresAt,
					sourceLink: job.source.link,
					notes: [],
				});
			});
		});

		describe('when the body has a source type and the content of a file', () => {
			const setup = () => {
				const currentUser = currentUserFactory.build();
				const sourceType = 'file-source';
				const content = '{"title":"Test board"}';
				const job = boardImportJobFactory.build({
					userId: currentUser.userId,
					source: { type: sourceType, link: undefined, content },
				});
				const bodyParams = { sourceType, content, targetType: job.target.type, targetId: job.target.id };
				boardImportUc.startImport.mockResolvedValueOnce(job);

				return { currentUser, job, sourceType, content, bodyParams };
			};

			it('should start the import for the current user, the file and the target', async () => {
				const { currentUser, job, sourceType, content, bodyParams } = setup();

				await controller.startImport(bodyParams, currentUser);

				expect(boardImportUc.startImport).toHaveBeenCalledWith(currentUser.userId, { sourceType, content }, job.target);
			});

			it('should return the job', async () => {
				const { currentUser, bodyParams, job } = setup();

				const response = await controller.startImport(bodyParams, currentUser);

				expect(response).toEqual({
					id: job.id,
					status: job.status,
					sourceType: job.source.type,
					createdAt: job.createdAt,
					expiresAt: job.expiresAt,
					sourceLink: job.source.link,
					notes: [],
				});
			});
		});

		describe('when the body has a link and the content of a file', () => {
			const setup = () => {
				const currentUser = currentUserFactory.build();
				const { target } = boardImportJobFactory.build();
				const bodyParams = {
					link: 'https://source.example/board/1',
					sourceType: 'file-source',
					content: '{"title":"Test board"}',
					targetType: target.type,
					targetId: target.id,
				};

				return { currentUser, bodyParams };
			};

			it('should throw a bad request exception and not start the import', async () => {
				const { currentUser, bodyParams } = setup();

				await expect(controller.startImport(bodyParams, currentUser)).rejects.toThrow(BadRequestException);

				expect(boardImportUc.startImport).not.toHaveBeenCalled();
			});
		});

		describe('when the body has a link and a source type', () => {
			const setup = () => {
				const currentUser = currentUserFactory.build();
				const { target } = boardImportJobFactory.build();
				const bodyParams = {
					link: 'https://source.example/board/1',
					sourceType: 'file-source',
					targetType: target.type,
					targetId: target.id,
				};

				return { currentUser, bodyParams };
			};

			it('should throw a bad request exception and not start the import', async () => {
				const { currentUser, bodyParams } = setup();

				await expect(controller.startImport(bodyParams, currentUser)).rejects.toThrow(BadRequestException);

				expect(boardImportUc.startImport).not.toHaveBeenCalled();
			});
		});

		describe('when the body has no link and no content of a file', () => {
			const setup = () => {
				const currentUser = currentUserFactory.build();
				const { target } = boardImportJobFactory.build();
				const bodyParams = { sourceType: 'file-source', targetType: target.type, targetId: target.id };

				return { currentUser, bodyParams };
			};

			it('should throw a bad request exception and not start the import', async () => {
				const { currentUser, bodyParams } = setup();

				await expect(controller.startImport(bodyParams, currentUser)).rejects.toThrow(BadRequestException);

				expect(boardImportUc.startImport).not.toHaveBeenCalled();
			});
		});

		describe('when the body has the content of a file and no source type', () => {
			const setup = () => {
				const currentUser = currentUserFactory.build();
				const { target } = boardImportJobFactory.build();
				const bodyParams = { content: '{"title":"Test board"}', targetType: target.type, targetId: target.id };

				return { currentUser, bodyParams };
			};

			it('should throw a bad request exception and not start the import', async () => {
				const { currentUser, bodyParams } = setup();

				await expect(controller.startImport(bodyParams, currentUser)).rejects.toThrow(BadRequestException);

				expect(boardImportUc.startImport).not.toHaveBeenCalled();
			});
		});
	});

	describe('getJob', () => {
		describe('when the use case returns a job', () => {
			const setup = () => {
				const currentUser = currentUserFactory.build();
				const job = boardImportJobFactory.build({ userId: currentUser.userId });
				boardImportUc.getJob.mockResolvedValueOnce(job);

				return { currentUser, job };
			};

			it('should get the job for the current user', async () => {
				const { currentUser, job } = setup();

				await controller.getJob({ jobId: job.id }, currentUser);

				expect(boardImportUc.getJob).toHaveBeenCalledWith(currentUser.userId, job.id);
			});

			it('should return the job', async () => {
				const { currentUser, job } = setup();

				const response = await controller.getJob({ jobId: job.id }, currentUser);

				expect(response).toEqual({
					id: job.id,
					status: job.status,
					sourceType: job.source.type,
					createdAt: job.createdAt,
					expiresAt: job.expiresAt,
					sourceLink: job.source.link,
					notes: [],
				});
			});
		});
	});

	describe('getJobs', () => {
		describe('when the use case returns jobs', () => {
			const setup = () => {
				const currentUser = currentUserFactory.build();
				const boardId = new ObjectId().toHexString();
				const plan = boardPlanFactory.build();
				const job = boardImportJobFactory.build({ userId: currentUser.userId, plan, boardId });
				const pagination = { skip: 1, limit: 2 };
				const queryParams = { targetType: job.target.type, targetId: job.target.id, ...pagination };
				const total = 5;
				boardImportUc.getJobs.mockResolvedValueOnce(new Page([job], total));

				return { currentUser, job, queryParams, pagination, total, plan, boardId };
			};

			it('should get the jobs of the current user for the target', async () => {
				const { currentUser, job, queryParams, pagination } = setup();

				await controller.getJobs(queryParams, currentUser);

				expect(boardImportUc.getJobs).toHaveBeenCalledWith(currentUser.userId, job.target, pagination);
			});

			it('should return the jobs with the title of the plan and the board', async () => {
				const { currentUser, job, queryParams, plan, boardId } = setup();

				const response = await controller.getJobs(queryParams, currentUser);

				expect(response.data).toEqual([expect.objectContaining({ id: job.id, title: plan.title, boardId })]);
			});

			it('should return the total number of jobs and the pagination', async () => {
				const { currentUser, queryParams, pagination, total } = setup();

				const response = await controller.getJobs(queryParams, currentUser);

				expect(response).toEqual(expect.objectContaining({ total, ...pagination }));
			});
		});
	});

	describe('hideJob', () => {
		describe('when the use case resolves', () => {
			const setup = () => {
				const currentUser = currentUserFactory.build();
				const job = boardImportJobFactory.build({ userId: currentUser.userId });

				return { currentUser, job };
			};

			it('should hide the job for the current user', async () => {
				const { currentUser, job } = setup();

				await controller.hideJob({ jobId: job.id }, currentUser);

				expect(boardImportUc.hideJob).toHaveBeenCalledWith(currentUser.userId, job.id);
			});
		});
	});
});
