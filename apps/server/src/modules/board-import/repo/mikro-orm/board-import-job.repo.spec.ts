import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { Logger } from '@infra/logger';
import { EntityManager, ObjectId } from '@mikro-orm/mongodb';
import { Test, type TestingModule } from '@nestjs/testing';
import { cleanupCollections } from '@testing/cleanup-collections';
import { MongoMemoryDatabaseModule } from '@testing/database';
import {
	type BoardImportCheckpoint,
	BoardImportJobLogReason,
	BoardImportJobRejectedError,
	BoardImportJobStatus,
	BoardImportJobUnreadableError,
	type BoardImportNote,
	BoardImportNoteType,
	type BoardImportOpenCard,
	BoardImportTargetType,
	IntermediateElementType,
	PlannedElementType,
} from '../../domain';
import { boardImportJobEntityFactory, boardImportJobFactory, boardPlanFactory } from '../../testing';
import { BoardImportJobEntity } from '../entity';
import { BoardImportJobMikroOrmRepo } from './board-import-job.repo';

describe(BoardImportJobMikroOrmRepo.name, () => {
	const newId = (): string => new ObjectId().toHexString();
	const plan = boardPlanFactory.build({
		columns: [
			{
				title: 'Column',
				cards: [{ title: 'Card', elements: [{ type: PlannedElementType.TEXT, html: '<p>Text</p>' }] }],
			},
			{ title: '', cards: [] },
		],
	});

	const runningAttempt = { status: BoardImportJobStatus.RUNNING, attempts: 2 };

	let module: TestingModule;
	let em: EntityManager;
	let repo: BoardImportJobMikroOrmRepo;
	let logger: DeepMocked<Logger>;

	beforeAll(async () => {
		module = await Test.createTestingModule({
			imports: [MongoMemoryDatabaseModule.forRoot({ entities: [BoardImportJobEntity] })],
			providers: [BoardImportJobMikroOrmRepo, { provide: Logger, useValue: createMock<Logger>() }],
		}).compile();

		em = module.get(EntityManager);
		repo = module.get(BoardImportJobMikroOrmRepo);
		logger = module.get(Logger);
	});

	afterAll(async () => {
		await module.close();
	});

	afterEach(async () => {
		await cleanupCollections(em);
		jest.resetAllMocks();
	});

	describe('save', () => {
		describe('when the job is new', () => {
			const setup = () => {
				const boardId = new ObjectId().toHexString();
				const notes: BoardImportNote[] = [
					{ type: BoardImportNoteType.BOARD_TITLE_SHORTENED },
					{
						type: BoardImportNoteType.ELEMENT_LEFT_OUT,
						sectionTitle: 'Section',
						cardTitle: 'Card',
						elementType: IntermediateElementType.NOT_SUPPORTED,
						elementKind: 'contact',
					},
				];
				const checkpoints: BoardImportCheckpoint[] = [
					{ columnId: newId(), cardIds: [newId(), newId()], notes: [] },
					{
						columnId: newId(),
						cardIds: [],
						notes: [],
						openCard: { cardId: newId(), elementIds: [newId(), undefined], writtenElements: 1 },
					},
				];
				const planWithNotes = { ...plan, notes };
				const job = boardImportJobFactory.build({
					attempts: 2,
					startedAt: new Date(),
					endedAt: new Date(),
					boardId,
					plan: planWithNotes,
					checkpoints,
				});

				return { job, boardId, planWithNotes, checkpoints };
			};

			it('should store the job', async () => {
				const { job, boardId } = setup();

				await repo.save(job);
				em.clear();

				const entity = await em.findOneOrFail(BoardImportJobEntity, { id: job.id });
				expect(entity).toMatchObject({
					id: job.id,
					status: job.status,
					userId: new ObjectId(job.userId),
					link: job.source.link,
					sourceType: job.source.type,
					targetType: job.target.type,
					targetId: new ObjectId(job.target.id),
					expiresAt: job.expiresAt,
					attempts: job.attempts,
					startedAt: job.startedAt,
					endedAt: job.endedAt,
					boardId: new ObjectId(boardId),
				});
			});

			it('should store the plan with its notes and the checkpoints of the job', async () => {
				const { job, planWithNotes, checkpoints } = setup();

				await repo.save(job);
				em.clear();

				const storedJob = await repo.findById(job.id);
				expect(storedJob?.plan).toEqual(planWithNotes);
				expect(storedJob?.checkpoints).toEqual(checkpoints);
			});
		});

		describe('when the new job has the content of an export file', () => {
			const setup = () => {
				const content = '{"formatversion":2}';
				const job = boardImportJobFactory.build({ source: { type: 'test-source', link: undefined, content } });

				return { job, content };
			};

			it('should store the content and no link', async () => {
				const { job, content } = setup();

				await repo.save(job);
				em.clear();

				const document = await em.getCollection(BoardImportJobEntity).findOne({ _id: new ObjectId(job.id) });
				expect(document?.content).toEqual(content);
				expect(document?.link).toBeUndefined();
			});
		});
	});

	describe('findById', () => {
		describe('when the job exists', () => {
			const setup = async () => {
				const boardId = new ObjectId();
				const entity = boardImportJobEntityFactory.build({
					attempts: 2,
					startedAt: new Date(),
					endedAt: new Date(),
					boardId,
				});
				await em.persist(entity).flush();
				em.clear();

				const expectedProps = {
					id: entity.id,
					status: entity.status,
					userId: entity.userId.toHexString(),
					source: { type: entity.sourceType, link: entity.link },
					target: { type: entity.targetType, id: entity.targetId.toHexString() },
					expiresAt: entity.expiresAt,
					attempts: entity.attempts,
					createdAt: entity.createdAt,
					startedAt: entity.startedAt,
					endedAt: entity.endedAt,
					boardId: boardId.toHexString(),
					checkpoints: [],
				};

				return { expectedProps };
			};

			it('should return the job', async () => {
				const { expectedProps } = await setup();

				const job = await repo.findById(expectedProps.id);

				expect(job?.getProps()).toEqual(expectedProps);
			});
		});

		describe('when the job has the content of an export file', () => {
			const setup = async () => {
				const content = '{"formatversion":2}';
				const entity = boardImportJobEntityFactory.build({ link: undefined, content });
				await em.persist(entity).flush();
				em.clear();

				const source = { type: entity.sourceType };

				return { id: entity.id, source };
			};

			it('should return the job without the content', async () => {
				const { id, source } = await setup();

				const job = await repo.findById(id);

				expect(job?.source).toEqual(source);
			});
		});

		describe('when the stored job has no attempt counter', () => {
			const setup = async () => {
				const entity = boardImportJobEntityFactory.build();
				await em.persist(entity).flush();
				await em
					.getCollection(BoardImportJobEntity)
					.updateOne({ _id: new ObjectId(entity.id) }, { $unset: { attempts: '' } });
				em.clear();
				const attempts = 0;

				return { id: entity.id, attempts };
			};

			it('should return a job with zero attempts', async () => {
				const { id, attempts } = await setup();

				const job = await repo.findById(id);

				expect(job?.attempts).toEqual(attempts);
			});
		});

		describe('when the stored job has no target', () => {
			const setup = async () => {
				const entity = boardImportJobEntityFactory.build();
				await em.persist(entity).flush();
				await em
					.getCollection(BoardImportJobEntity)
					.updateOne({ _id: new ObjectId(entity.id) }, { $unset: { targetType: '', targetId: '' } });
				em.clear();

				return { id: entity.id };
			};

			it('should throw an unreadable error', async () => {
				const { id } = await setup();

				await expect(repo.findById(id)).rejects.toThrow(BoardImportJobUnreadableError);
			});
		});

		describe('when the job is loaded and then changed in the database', () => {
			const setup = async () => {
				const entity = boardImportJobEntityFactory.build();
				await em.persist(entity).flush();
				const status = BoardImportJobStatus.RUNNING;
				await em.getCollection(BoardImportJobEntity).updateOne({ _id: new ObjectId(entity.id) }, { $set: { status } });

				return { id: entity.id, status };
			};

			it('should return the stored status', async () => {
				const { id, status } = await setup();

				const job = await repo.findById(id);

				expect(job?.status).toEqual(status);
			});
		});

		describe('when the job does not exist', () => {
			const setup = () => {
				const id = new ObjectId().toHexString();

				return { id };
			};

			it('should return null', async () => {
				const { id } = setup();

				const job = await repo.findById(id);

				expect(job).toBeNull();
			});
		});
	});

	describe('startAttempt', () => {
		describe('when the job is waiting', () => {
			const setup = async () => {
				const entity = boardImportJobEntityFactory.build();
				await em.persist(entity).flush();
				em.clear();
				const now = new Date('2026-01-01T00:00:00.000Z');
				const status = BoardImportJobStatus.RUNNING;
				const attempts = 1;

				return { id: entity.id, now, status, attempts, createdAt: entity.createdAt };
			};

			it('should return the running job with one attempt, the start time and the creation date', async () => {
				const { id, now, status, attempts, createdAt } = await setup();

				const job = await repo.startAttempt(id, now);

				expect(job?.getProps()).toMatchObject({ id, status, attempts, startedAt: now, createdAt });
			});

			it('should store the change', async () => {
				const { id, now, status, attempts } = await setup();

				await repo.startAttempt(id, now);
				em.clear();

				const entity = await em.findOneOrFail(BoardImportJobEntity, { id });
				expect(entity).toMatchObject({ status, attempts, startedAt: now });
			});
		});

		describe('when the job has the content of an export file', () => {
			const setup = async () => {
				const content = '{"formatversion":2}';
				const entity = boardImportJobEntityFactory.build({ link: undefined, content });
				await em.persist(entity).flush();
				em.clear();

				const source = { type: entity.sourceType, content };

				return { id: entity.id, source };
			};

			it('should return the job with the content', async () => {
				const { id, source } = await setup();

				const job = await repo.startAttempt(id, new Date());

				expect(job?.source).toEqual(source);
			});
		});

		describe('when the job is running', () => {
			const setup = async () => {
				const startedAt = new Date('2026-01-01T00:00:00.000Z');
				const attempts = 1;
				const entity = boardImportJobEntityFactory.build({
					status: BoardImportJobStatus.RUNNING,
					attempts,
					startedAt,
				});
				await em.persist(entity).flush();
				em.clear();
				const now = new Date('2026-01-01T00:05:00.000Z');

				return { id: entity.id, now, startedAt, attempts };
			};

			it('should count the attempt and keep the start time', async () => {
				const { id, now, startedAt, attempts } = await setup();

				const job = await repo.startAttempt(id, now);

				expect(job?.attempts).toEqual(attempts + 1);
				expect(job?.startedAt).toEqual(startedAt);
			});
		});

		describe('when the stored job has no attempt counter', () => {
			const setup = async () => {
				const entity = boardImportJobEntityFactory.build();
				await em.persist(entity).flush();
				await em
					.getCollection(BoardImportJobEntity)
					.updateOne({ _id: new ObjectId(entity.id) }, { $unset: { attempts: '' } });
				em.clear();
				const attempts = 1;

				return { id: entity.id, attempts };
			};

			it('should return a job with one attempt', async () => {
				const { id, attempts } = await setup();

				const job = await repo.startAttempt(id, new Date());

				expect(job?.attempts).toEqual(attempts);
			});
		});

		describe.each([BoardImportJobStatus.FINISHED, BoardImportJobStatus.FAILED])(
			'when the job has the end status %s',
			(status) => {
				const setup = async () => {
					const entity = boardImportJobEntityFactory.build({ status });
					await em.persist(entity).flush();
					em.clear();

					return { id: entity.id, attempts: entity.attempts };
				};

				it('should return null and not change the job', async () => {
					const { id, attempts } = await setup();

					const job = await repo.startAttempt(id, new Date());

					const entity = await em.findOneOrFail(BoardImportJobEntity, { id });
					expect(job).toBeNull();
					expect(entity).toMatchObject({ status, attempts });
				});
			}
		);

		describe('when the job has a plan and checkpoints', () => {
			const setup = async () => {
				const columnId = new ObjectId();
				const cardId = new ObjectId();
				const entity = boardImportJobEntityFactory.build({
					...runningAttempt,
					plan,
					checkpoints: [{ columnId, cardIds: [cardId] }],
				});
				await em.persist(entity).flush();
				em.clear();
				const checkpoints: BoardImportCheckpoint[] = [
					{ columnId: columnId.toHexString(), cardIds: [cardId.toHexString()], notes: [] },
				];

				return { id: entity.id, checkpoints };
			};

			it('should return the job with its plan and checkpoints', async () => {
				const { id, checkpoints } = await setup();

				const job = await repo.startAttempt(id, new Date());

				expect(job?.plan).toEqual(plan);
				expect(job?.checkpoints).toEqual(checkpoints);
			});
		});
	});

	describe('countJobs', () => {
		const maxTimeInMs = 1000;

		describe('when jobs of two sources have different statuses', () => {
			const setup = async () => {
				const sourceType = 'first-source';
				const otherSourceType = 'second-source';
				const entities = [
					...boardImportJobEntityFactory.buildList(2, { sourceType, status: BoardImportJobStatus.WAITING }),
					boardImportJobEntityFactory.build({ sourceType, status: BoardImportJobStatus.RUNNING }),
					boardImportJobEntityFactory.build({ sourceType: otherSourceType, status: BoardImportJobStatus.RUNNING }),
					boardImportJobEntityFactory.build({ sourceType, status: BoardImportJobStatus.FINISHED }),
					boardImportJobEntityFactory.build({ sourceType: otherSourceType, status: BoardImportJobStatus.FAILED }),
				];
				await em.persist(entities).flush();
				em.clear();

				const statuses = [BoardImportJobStatus.WAITING, BoardImportJobStatus.RUNNING];
				const expectedCounts = [
					{ sourceType, status: BoardImportJobStatus.WAITING, count: 2 },
					{ sourceType, status: BoardImportJobStatus.RUNNING, count: 1 },
					{ sourceType: otherSourceType, status: BoardImportJobStatus.RUNNING, count: 1 },
				];

				return { statuses, expectedCounts };
			};

			it('should count the jobs with the given statuses for each source and status', async () => {
				const { statuses, expectedCounts } = await setup();

				const result = await repo.countJobs(statuses, maxTimeInMs);

				expect(result).toHaveLength(expectedCounts.length);
				expect(result).toEqual(expect.arrayContaining(expectedCounts));
			});
		});

		describe('when a start time is given', () => {
			const setup = async () => {
				const startedBefore = new Date('2026-01-01T00:30:00.000Z');
				const status = BoardImportJobStatus.RUNNING;
				const earlyJob = boardImportJobEntityFactory.build({
					status,
					startedAt: new Date(startedBefore.getTime() - 1000),
				});
				const lateJob = boardImportJobEntityFactory.build({ status, startedAt: startedBefore });
				const waitingJob = boardImportJobEntityFactory.build();
				await em.persist([earlyJob, lateJob, waitingJob]).flush();
				em.clear();

				const expectedCounts = [{ sourceType: earlyJob.sourceType, status, count: 1 }];

				return { startedBefore, status, expectedCounts };
			};

			it('should count only the jobs that started before that time', async () => {
				const { startedBefore, status, expectedCounts } = await setup();

				const result = await repo.countJobs([status], maxTimeInMs, startedBefore);

				expect(result).toEqual(expectedCounts);
			});
		});

		describe('when no job has one of the statuses', () => {
			it('should return an empty list', async () => {
				const result = await repo.countJobs([BoardImportJobStatus.RUNNING], maxTimeInMs);

				expect(result).toEqual([]);
			});
		});
	});

	describe('finishAttempt', () => {
		describe('when the job is running in the given attempt', () => {
			const setup = async () => {
				const entity = boardImportJobEntityFactory.build({ status: BoardImportJobStatus.RUNNING, attempts: 2 });
				const updatedAt = new Date('2026-01-01T00:00:00.000Z');
				entity.updatedAt = updatedAt;
				await em.persist(entity).flush();
				em.clear();
				const status = BoardImportJobStatus.FINISHED;

				return { id: entity.id, attempts: entity.attempts, updatedAt, status };
			};

			it('should store the status finished and return true', async () => {
				const { id, attempts, status } = await setup();

				const result = await repo.finishAttempt(id, attempts);

				const entity = await em.findOneOrFail(BoardImportJobEntity, { id });
				expect(result).toEqual(true);
				expect(entity).toMatchObject({ status, attempts });
			});

			it('should update the change date', async () => {
				const { id, attempts, updatedAt } = await setup();

				await repo.finishAttempt(id, attempts);

				const entity = await em.findOneOrFail(BoardImportJobEntity, { id });
				expect(entity.updatedAt.getTime()).toBeGreaterThan(updatedAt.getTime());
			});

			it('should store the end time', async () => {
				const { id, attempts, updatedAt } = await setup();

				await repo.finishAttempt(id, attempts);

				const entity = await em.findOneOrFail(BoardImportJobEntity, { id });
				expect(entity.endedAt?.getTime()).toBeGreaterThan(updatedAt.getTime());
			});

			it('should store no failure reason field', async () => {
				const { id, attempts } = await setup();

				await repo.finishAttempt(id, attempts);

				const document = await em.getCollection(BoardImportJobEntity).findOne({ _id: new ObjectId(id) });
				expect(document).not.toHaveProperty('failureReason');
			});
		});

		describe('when the job is running in a later attempt', () => {
			const setup = async () => {
				const entity = boardImportJobEntityFactory.build({ status: BoardImportJobStatus.RUNNING, attempts: 2 });
				await em.persist(entity).flush();
				em.clear();
				const outdatedAttempts = entity.attempts - 1;

				return { id: entity.id, attempts: entity.attempts, status: entity.status, outdatedAttempts };
			};

			it('should not change the job and return false', async () => {
				const { id, attempts, status, outdatedAttempts } = await setup();

				const result = await repo.finishAttempt(id, outdatedAttempts);

				const entity = await em.findOneOrFail(BoardImportJobEntity, { id });
				expect(result).toEqual(false);
				expect(entity).toMatchObject({ status, attempts });
			});
		});

		describe('when the job already has the end status failed', () => {
			const setup = async () => {
				const entity = boardImportJobEntityFactory.build({ status: BoardImportJobStatus.FAILED, attempts: 2 });
				await em.persist(entity).flush();
				em.clear();

				return { id: entity.id, attempts: entity.attempts, status: entity.status };
			};

			it('should not change the job and return false', async () => {
				const { id, attempts, status } = await setup();

				const result = await repo.finishAttempt(id, attempts);

				const entity = await em.findOneOrFail(BoardImportJobEntity, { id });
				expect(result).toEqual(false);
				expect(entity.status).toEqual(status);
			});
		});
	});

	describe('failAttempt', () => {
		describe('when the job is running in the given attempt', () => {
			const setup = async () => {
				const entity = boardImportJobEntityFactory.build({ status: BoardImportJobStatus.RUNNING, attempts: 2 });
				const updatedAt = new Date('2026-01-01T00:00:00.000Z');
				entity.updatedAt = updatedAt;
				await em.persist(entity).flush();
				em.clear();
				const status = BoardImportJobStatus.FAILED;
				const reason = BoardImportJobLogReason.SOURCE_NOT_READABLE;

				return { id: entity.id, attempts: entity.attempts, updatedAt, status, reason };
			};

			it('should store the status failed with the reason and return true', async () => {
				const { id, attempts, status, reason } = await setup();

				const result = await repo.failAttempt(id, attempts, reason);

				const entity = await em.findOneOrFail(BoardImportJobEntity, { id });
				expect(result).toEqual(true);
				expect(entity).toMatchObject({ status, attempts, failureReason: reason });
			});

			it('should update the change date', async () => {
				const { id, attempts, updatedAt, reason } = await setup();

				await repo.failAttempt(id, attempts, reason);

				const entity = await em.findOneOrFail(BoardImportJobEntity, { id });
				expect(entity.updatedAt.getTime()).toBeGreaterThan(updatedAt.getTime());
			});

			it('should store the end time', async () => {
				const { id, attempts, updatedAt, reason } = await setup();

				await repo.failAttempt(id, attempts, reason);

				const entity = await em.findOneOrFail(BoardImportJobEntity, { id });
				expect(entity.endedAt?.getTime()).toBeGreaterThan(updatedAt.getTime());
			});
		});

		describe('when the job is running in a later attempt', () => {
			const setup = async () => {
				const entity = boardImportJobEntityFactory.build({ status: BoardImportJobStatus.RUNNING, attempts: 2 });
				await em.persist(entity).flush();
				em.clear();
				const outdatedAttempts = entity.attempts - 1;
				const reason = BoardImportJobLogReason.SOURCE_NOT_READABLE;

				return { id: entity.id, attempts: entity.attempts, status: entity.status, outdatedAttempts, reason };
			};

			it('should not change the job and return false', async () => {
				const { id, attempts, status, outdatedAttempts, reason } = await setup();

				const result = await repo.failAttempt(id, outdatedAttempts, reason);

				const entity = await em.findOneOrFail(BoardImportJobEntity, { id });
				expect(result).toEqual(false);
				expect(entity).toMatchObject({ status, attempts });
				expect(entity.failureReason).toBeUndefined();
			});
		});

		describe('when the job already has the end status finished', () => {
			const setup = async () => {
				const entity = boardImportJobEntityFactory.build({ status: BoardImportJobStatus.FINISHED, attempts: 2 });
				await em.persist(entity).flush();
				em.clear();
				const reason = BoardImportJobLogReason.SOURCE_NOT_READABLE;

				return { id: entity.id, attempts: entity.attempts, status: entity.status, reason };
			};

			it('should not change the job and return false', async () => {
				const { id, attempts, status, reason } = await setup();

				const result = await repo.failAttempt(id, attempts, reason);

				const entity = await em.findOneOrFail(BoardImportJobEntity, { id });
				expect(result).toEqual(false);
				expect(entity.status).toEqual(status);
			});
		});
	});

	describe('failIfWaiting', () => {
		describe('when the job is waiting', () => {
			const setup = async () => {
				const entity = boardImportJobEntityFactory.build();
				const updatedAt = new Date('2026-01-01T00:00:00.000Z');
				entity.updatedAt = updatedAt;
				await em.persist(entity).flush();
				em.clear();
				const status = BoardImportJobStatus.FAILED;

				return { id: entity.id, status, updatedAt };
			};

			it('should set the job to failed and return true', async () => {
				const { id, status } = await setup();

				const result = await repo.failIfWaiting(id);

				const entity = await em.findOneOrFail(BoardImportJobEntity, { id });
				expect(result).toEqual(true);
				expect(entity.status).toEqual(status);
			});

			it('should update the change date', async () => {
				const { id, updatedAt } = await setup();

				await repo.failIfWaiting(id);

				const entity = await em.findOneOrFail(BoardImportJobEntity, { id });
				expect(entity.updatedAt.getTime()).toBeGreaterThan(updatedAt.getTime());
			});

			it('should store the end time', async () => {
				const { id, updatedAt } = await setup();

				await repo.failIfWaiting(id);

				const entity = await em.findOneOrFail(BoardImportJobEntity, { id });
				expect(entity.endedAt?.getTime()).toBeGreaterThan(updatedAt.getTime());
			});
		});

		describe('when a worker took the job', () => {
			const setup = async () => {
				const status = BoardImportJobStatus.RUNNING;
				const entity = boardImportJobEntityFactory.build({ status });
				await em.persist(entity).flush();
				em.clear();

				return { id: entity.id, status };
			};

			it('should not change the job and return false', async () => {
				const { id, status } = await setup();

				const result = await repo.failIfWaiting(id);

				const entity = await em.findOneOrFail(BoardImportJobEntity, { id });
				expect(result).toEqual(false);
				expect(entity.status).toEqual(status);
			});
		});
	});

	describe('findByUserAndTarget', () => {
		describe('when the user has jobs for the target and other jobs exist', () => {
			const setup = async () => {
				const userId = new ObjectId();
				const targetId = new ObjectId();
				const targetType = BoardImportTargetType.COURSE;
				const [oldJob, middleJob, newJob] = boardImportJobEntityFactory.buildList(3, { userId, targetId, targetType });
				const jobOfOtherUser = boardImportJobEntityFactory.build({ targetId, targetType });
				const jobOfOtherTarget = boardImportJobEntityFactory.build({ userId, targetType });
				const jobOfOtherTargetType = boardImportJobEntityFactory.build({
					userId,
					targetId,
					targetType: BoardImportTargetType.ROOM,
				});
				await em.persist([oldJob, middleJob, newJob, jobOfOtherUser, jobOfOtherTarget, jobOfOtherTargetType]).flush();
				const collection = em.getCollection(BoardImportJobEntity);
				const now = Date.now();
				await collection.updateOne({ _id: new ObjectId(oldJob.id) }, { $set: { createdAt: new Date(now - 2000) } });
				await collection.updateOne({ _id: new ObjectId(middleJob.id) }, { $set: { createdAt: new Date(now - 1000) } });
				await collection.updateOne({ _id: new ObjectId(newJob.id) }, { $set: { createdAt: new Date(now) } });
				em.clear();

				const target = { type: targetType, id: targetId.toHexString() };

				return { userId: userId.toHexString(), target, oldJob, middleJob, newJob };
			};

			it('should return only the jobs of the user for the target, the newest first', async () => {
				const { userId, target, oldJob, middleJob, newJob } = await setup();

				const page = await repo.findByUserAndTarget(userId, target, {});

				expect(page.data.map((job) => job.id)).toEqual([newJob.id, middleJob.id, oldJob.id]);
				expect(page.total).toEqual(3);
			});

			it('should return the requested page and the total number of jobs', async () => {
				const { userId, target, middleJob } = await setup();

				const page = await repo.findByUserAndTarget(userId, target, { skip: 1, limit: 1 });

				expect(page.data.map((job) => job.id)).toEqual([middleJob.id]);
				expect(page.total).toEqual(3);
			});
		});

		describe('when the user has a hidden job for the target', () => {
			const setup = async () => {
				const userId = new ObjectId();
				const targetId = new ObjectId();
				const shownJob = boardImportJobEntityFactory.build({ userId, targetId });
				const hiddenJob = boardImportJobEntityFactory.build({
					userId,
					targetId,
					status: BoardImportJobStatus.FAILED,
					isHidden: true,
				});
				await em.persist([shownJob, hiddenJob]).flush();
				em.clear();

				const target = { type: shownJob.targetType, id: targetId.toHexString() };

				return { userId: userId.toHexString(), target, shownJob };
			};

			it('should leave out the hidden job and not count it', async () => {
				const { userId, target, shownJob } = await setup();

				const page = await repo.findByUserAndTarget(userId, target, {});

				expect(page.data.map((job) => job.id)).toEqual([shownJob.id]);
				expect(page.total).toEqual(1);
			});
		});

		describe('when a job of the user for the target is unreadable', () => {
			const setup = async () => {
				const userId = new ObjectId();
				const targetId = new ObjectId();
				const targetType = BoardImportTargetType.ROOM;
				const [readableJob, unreadableJob] = boardImportJobEntityFactory.buildList(2, { userId, targetId, targetType });
				await em.persist([readableJob, unreadableJob]).flush();
				await em
					.getCollection('board-import-jobs')
					.updateOne({ _id: new ObjectId(unreadableJob.id) }, { $set: { checkpoints: [{}] } });
				em.clear();

				const target = { type: targetType, id: targetId.toHexString() };

				return { userId: userId.toHexString(), target, readableJob, unreadableJob };
			};

			it('should leave out the unreadable job and count it in the total', async () => {
				const { userId, target, readableJob } = await setup();

				const page = await repo.findByUserAndTarget(userId, target, {});

				expect(page.data.map((job) => job.id)).toEqual([readableJob.id]);
				expect(page.total).toEqual(2);
			});

			it('should log the unreadable job', async () => {
				const { userId, target, unreadableJob } = await setup();

				await repo.findByUserAndTarget(userId, target, {});

				expect(logger.warning).toHaveBeenCalledWith('Board import job skipped', {
					jobId: unreadableJob.id,
					reason: BoardImportJobLogReason.JOB_UNREADABLE,
				});
			});
		});
	});

	describe('hideIfFailed', () => {
		describe('when the job is failed', () => {
			const setup = async () => {
				const entity = boardImportJobEntityFactory.build({ status: BoardImportJobStatus.FAILED });
				const otherEntity = boardImportJobEntityFactory.build({ status: BoardImportJobStatus.FAILED });
				await em.persist([entity, otherEntity]).flush();
				em.clear();

				return { entity, otherEntity };
			};

			it('should mark the job as hidden and return true', async () => {
				const { entity } = await setup();

				const result = await repo.hideIfFailed(entity.id);

				const job = await repo.findById(entity.id);
				expect(result).toEqual(true);
				expect(job?.isHidden).toEqual(true);
			});

			it('should not change another job', async () => {
				const { entity, otherEntity } = await setup();

				await repo.hideIfFailed(entity.id);

				const otherJob = await repo.findById(otherEntity.id);
				expect(otherJob?.isHidden).toEqual(false);
			});
		});

		describe.each([BoardImportJobStatus.WAITING, BoardImportJobStatus.RUNNING, BoardImportJobStatus.FINISHED])(
			'when the job is %s',
			(status) => {
				const setup = async () => {
					const entity = boardImportJobEntityFactory.build({ status });
					await em.persist(entity).flush();
					em.clear();

					return { entity };
				};

				it('should not hide the job and return false', async () => {
					const { entity } = await setup();

					const result = await repo.hideIfFailed(entity.id);

					const job = await repo.findById(entity.id);
					expect(result).toEqual(false);
					expect(job?.isHidden).toEqual(false);
				});
			}
		);
	});

	describe('countOpenByUser', () => {
		describe('when the user has jobs in each status and another user has an open job', () => {
			const setup = async () => {
				const userId = new ObjectId();
				const openStatuses = [BoardImportJobStatus.WAITING, BoardImportJobStatus.RUNNING];
				const endStatuses = [BoardImportJobStatus.FINISHED, BoardImportJobStatus.FAILED];
				const jobsOfUser = [...openStatuses, ...endStatuses].map((status) =>
					boardImportJobEntityFactory.build({ userId, status })
				);
				const jobOfOtherUser = boardImportJobEntityFactory.build({ status: BoardImportJobStatus.WAITING });
				await em.persist([...jobsOfUser, jobOfOtherUser]).flush();
				em.clear();
				const createdAfter = new Date(Date.now() - 60 * 60 * 1000);
				const expectedCount = openStatuses.length;

				return { userId: userId.toHexString(), createdAfter, expectedCount };
			};

			it('should return the number of jobs of the user without an end status', async () => {
				const { userId, createdAfter, expectedCount } = await setup();

				const result = await repo.countOpenByUser(userId, createdAfter);

				expect(result).toEqual(expectedCount);
			});
		});

		describe('when an open job of the user was created before the given date', () => {
			const setup = async () => {
				const userId = new ObjectId();
				const createdAfter = new Date(Date.now() - 60 * 60 * 1000);
				const oldJob = boardImportJobEntityFactory.build({ userId, status: BoardImportJobStatus.RUNNING });
				const newJob = boardImportJobEntityFactory.build({ userId, status: BoardImportJobStatus.WAITING });
				await em.persist([oldJob, newJob]).flush();
				await em
					.getCollection(BoardImportJobEntity)
					.updateOne({ _id: new ObjectId(oldJob.id) }, { $set: { createdAt: new Date(createdAfter.getTime() - 1) } });
				em.clear();
				const expectedCount = 1;

				return { userId: userId.toHexString(), createdAfter, expectedCount };
			};

			it('should not count that job', async () => {
				const { userId, createdAfter, expectedCount } = await setup();

				const result = await repo.countOpenByUser(userId, createdAfter);

				expect(result).toEqual(expectedCount);
			});
		});
	});

	describe('failIfOpen', () => {
		describe.each([BoardImportJobStatus.WAITING, BoardImportJobStatus.RUNNING])('when the job is %s', (status) => {
			const setup = async () => {
				const entity = boardImportJobEntityFactory.build({ status });
				await em.persist(entity).flush();
				await em
					.getCollection(BoardImportJobEntity)
					.updateOne({ _id: new ObjectId(entity.id) }, { $unset: { targetType: '', targetId: '' } });
				em.clear();
				const expectedStatus = BoardImportJobStatus.FAILED;

				return { id: entity.id, expectedStatus };
			};

			it('should set the job to failed without reading it and return true', async () => {
				const { id, expectedStatus } = await setup();

				const result = await repo.failIfOpen(id);

				const document = await em.getCollection(BoardImportJobEntity).findOne({ _id: new ObjectId(id) });
				expect(result).toEqual(true);
				expect(document?.status).toEqual(expectedStatus);
			});

			it('should store the end time', async () => {
				const { id } = await setup();

				await repo.failIfOpen(id);

				const document = await em.getCollection(BoardImportJobEntity).findOne({ _id: new ObjectId(id) });
				expect(document?.endedAt).toEqual(expect.any(Date));
			});
		});

		describe.each([BoardImportJobStatus.FINISHED, BoardImportJobStatus.FAILED])('when the job is %s', (status) => {
			const setup = async () => {
				const entity = boardImportJobEntityFactory.build({ status });
				await em.persist(entity).flush();
				em.clear();

				return { id: entity.id, status };
			};

			it('should not change the job and return false', async () => {
				const { id, status } = await setup();

				const result = await repo.failIfOpen(id);

				const entity = await em.findOneOrFail(BoardImportJobEntity, { id });
				expect(result).toEqual(false);
				expect(entity.status).toEqual(status);
			});
		});
	});

	describe('failIfOverdue', () => {
		const createdBefore = new Date('2026-01-01T06:00:00.000Z');
		const startedBefore = new Date('2026-01-01T11:35:00.000Z');
		const before = (date: Date): Date => new Date(date.getTime() - 1);
		const after = (date: Date): Date => new Date(date.getTime() + 1);

		const setup = async (status: BoardImportJobStatus, createdAt: Date, startedAt?: Date) => {
			const entity = boardImportJobEntityFactory.build({ status, startedAt });
			await em.persist(entity).flush();
			await em.getCollection(BoardImportJobEntity).updateOne({ _id: new ObjectId(entity.id) }, { $set: { createdAt } });
			em.clear();

			return { id: entity.id, status };
		};

		describe.each([
			['a waiting job that did not start and was created before the date', BoardImportJobStatus.WAITING, undefined],
			['a running job that started before the date', BoardImportJobStatus.RUNNING, before(startedBefore)],
			['a waiting job that started before the date', BoardImportJobStatus.WAITING, before(startedBefore)],
		])('when it is %s', (_, status, startedAt) => {
			it('should set the job to failed and return true', async () => {
				const { id } = await setup(status, before(createdBefore), startedAt);

				const result = await repo.failIfOverdue(id, createdBefore, startedBefore);

				const entity = await em.findOneOrFail(BoardImportJobEntity, { id });
				expect(result).toEqual(true);
				expect(entity.status).toEqual(BoardImportJobStatus.FAILED);
			});

			it('should store the end time', async () => {
				const { id } = await setup(status, before(createdBefore), startedAt);

				await repo.failIfOverdue(id, createdBefore, startedBefore);

				const entity = await em.findOneOrFail(BoardImportJobEntity, { id });
				expect(entity.endedAt).toEqual(expect.any(Date));
			});
		});

		describe.each([
			[
				'a waiting job that did not start and was created after the date',
				BoardImportJobStatus.WAITING,
				after(createdBefore),
				undefined,
			],
			[
				'a running job that was created before the date but started after the date',
				BoardImportJobStatus.RUNNING,
				before(createdBefore),
				after(startedBefore),
			],
			['a finished job', BoardImportJobStatus.FINISHED, before(createdBefore), before(startedBefore)],
		])('when it is %s', (_, status, createdAt, startedAt) => {
			it('should not change the job and return false', async () => {
				const { id } = await setup(status, createdAt, startedAt);

				const result = await repo.failIfOverdue(id, createdBefore, startedBefore);

				const entity = await em.findOneOrFail(BoardImportJobEntity, { id });
				expect(result).toEqual(false);
				expect(entity.status).toEqual(status);
			});
		});
	});

	describe('setBoardId', () => {
		describe('when the job exists', () => {
			const setup = async () => {
				const entity = boardImportJobEntityFactory.build(runningAttempt);
				await em.persist(entity).flush();
				em.clear();
				const boardId = new ObjectId().toHexString();

				return { id: entity.id, boardId };
			};

			it('should store the board', async () => {
				const { id, boardId } = await setup();

				await repo.setBoardId(id, runningAttempt.attempts, boardId);

				const job = await repo.findById(id);
				expect(job?.boardId).toEqual(boardId);
			});
		});
	});

	describe('resetBoard', () => {
		describe('when the job has a board with checkpoints', () => {
			const setup = async () => {
				const entity = boardImportJobEntityFactory.build({
					...runningAttempt,
					boardId: new ObjectId(),
					plan,
					checkpoints: [{ columnId: new ObjectId(), cardIds: [new ObjectId()] }],
				});
				await em.persist(entity).flush();
				em.clear();

				return { id: entity.id };
			};

			it('should remove the board and the checkpoints from the job', async () => {
				const { id } = await setup();

				await repo.resetBoard(id, runningAttempt.attempts);

				const job = await repo.findById(id);
				expect(job?.boardId).toBeUndefined();
				expect(job?.checkpoints).toEqual([]);
			});

			it('should keep the plan of the job', async () => {
				const { id } = await setup();

				await repo.resetBoard(id, runningAttempt.attempts);

				const job = await repo.findById(id);
				expect(job?.plan).toEqual(plan);
			});
		});
	});

	describe('setPlan', () => {
		describe('when the job is running in the attempt', () => {
			const setup = async () => {
				const entity = boardImportJobEntityFactory.build(runningAttempt);
				await em.persist(entity).flush();
				em.clear();
				const notes: BoardImportNote[] = [
					{ type: BoardImportNoteType.BOARD_DESCRIPTION_LEFT_OUT },
					{
						type: BoardImportNoteType.ELEMENT_LEFT_OUT,
						sectionTitle: 'Section',
						cardTitle: '',
						elementType: IntermediateElementType.LINK,
					},
				];

				return { id: entity.id, planWithNotes: { ...plan, notes } };
			};

			it('should store the plan with its notes', async () => {
				const { id, planWithNotes } = await setup();

				await repo.setPlan(id, runningAttempt.attempts, planWithNotes);
				em.clear();

				const job = await repo.findById(id);
				expect(job?.plan).toEqual(planWithNotes);
			});
		});

		describe('when the job has the content of an export file', () => {
			const setup = async () => {
				const entity = boardImportJobEntityFactory.build({
					...runningAttempt,
					link: undefined,
					content: '{"formatversion":2}',
				});
				await em.persist(entity).flush();
				em.clear();

				return { id: entity.id };
			};

			it('should remove the content', async () => {
				const { id } = await setup();

				await repo.setPlan(id, runningAttempt.attempts, plan);

				const document = await em.getCollection(BoardImportJobEntity).findOne({ _id: new ObjectId(id) });
				expect(document?.plan).toBeDefined();
				expect(document).not.toHaveProperty('content');
			});
		});
	});

	describe('addColumnCheckpoint', () => {
		describe('when the job has a checkpoint', () => {
			const setup = async () => {
				const firstColumnId = new ObjectId();
				const firstCardId = new ObjectId();
				const entity = boardImportJobEntityFactory.build({
					...runningAttempt,
					checkpoints: [{ columnId: firstColumnId, cardIds: [firstCardId] }],
				});
				await em.persist(entity).flush();
				em.clear();
				const columnId = newId();
				const expected: BoardImportCheckpoint[] = [
					{ columnId: firstColumnId.toHexString(), cardIds: [firstCardId.toHexString()], notes: [] },
					{ columnId, cardIds: [], notes: [] },
				];

				return { id: entity.id, columnId, expected };
			};

			it('should add a checkpoint for the column after the other checkpoints', async () => {
				const { id, columnId, expected } = await setup();

				await repo.addColumnCheckpoint(id, runningAttempt.attempts, columnId);

				const job = await repo.findById(id);
				expect(job?.checkpoints).toEqual(expected);
			});
		});

		describe('when the job has no checkpoints', () => {
			const setup = async () => {
				const entity = boardImportJobEntityFactory.build(runningAttempt);
				await em.persist(entity).flush();
				em.clear();
				const columnId = newId();

				return { id: entity.id, columnId };
			};

			it('should add the first checkpoint', async () => {
				const { id, columnId } = await setup();

				await repo.addColumnCheckpoint(id, runningAttempt.attempts, columnId);

				const job = await repo.findById(id);
				expect(job?.checkpoints).toEqual([{ columnId, cardIds: [], notes: [] }]);
			});
		});
	});

	describe('writes for the cards of a column', () => {
		const setupColumn = async (hasOpenCard: boolean) => {
			const firstColumnId = new ObjectId();
			const secondColumnId = new ObjectId();
			const firstCardId = new ObjectId();
			const cardId = newId();
			const elementIds = [newId(), undefined, newId()];
			const openCard: BoardImportOpenCard = { cardId, elementIds, writtenElements: 0 };
			const storedOpenCard = {
				cardId: new ObjectId(cardId),
				elementIds: elementIds.map((elementId) => (elementId ? new ObjectId(elementId) : null)),
				writtenElements: 0,
			};
			const entity = boardImportJobEntityFactory.build({
				...runningAttempt,
				checkpoints: [
					{ columnId: firstColumnId, cardIds: [] },
					{ columnId: secondColumnId, cardIds: [firstCardId], openCard: hasOpenCard ? storedOpenCard : undefined },
				],
			});
			await em.persist(entity).flush();
			em.clear();
			const columnIndex = 1;
			const note: BoardImportNote = {
				type: BoardImportNoteType.ELEMENT_SIMPLIFIED,
				sectionTitle: 'Section',
				cardTitle: 'Card',
				elementType: PlannedElementType.VIDEO_CONFERENCE,
			};
			const firstCheckpoint: BoardImportCheckpoint = { columnId: firstColumnId.toHexString(), cardIds: [], notes: [] };
			const secondCheckpoint: BoardImportCheckpoint = {
				columnId: secondColumnId.toHexString(),
				cardIds: [firstCardId.toHexString()],
				notes: [],
			};

			return { id: entity.id, columnIndex, cardId, openCard, note, firstCheckpoint, secondCheckpoint };
		};

		describe('setOpenCard', () => {
			describe('when the column has no open card', () => {
				const setup = () => setupColumn(false);

				it('should store the open card and add its notes to the column', async () => {
					const { id, columnIndex, openCard, note, firstCheckpoint, secondCheckpoint } = await setup();

					await repo.setOpenCard(id, runningAttempt.attempts, columnIndex, openCard, [note]);

					const job = await repo.findById(id);
					expect(job?.checkpoints).toEqual([firstCheckpoint, { ...secondCheckpoint, notes: [note], openCard }]);
				});
			});
		});

		describe('setWrittenElements', () => {
			describe('when the column has an open card', () => {
				const setup = async () => {
					const result = await setupColumn(true);
					const writtenElements = 2;

					return { ...result, writtenElements };
				};

				it('should set the number of written elements of the open card and add the notes to the column', async () => {
					const { id, columnIndex, openCard, note, firstCheckpoint, secondCheckpoint, writtenElements } = await setup();

					await repo.setWrittenElements(id, runningAttempt.attempts, columnIndex, writtenElements, [note]);

					const job = await repo.findById(id);
					expect(job?.checkpoints).toEqual([
						firstCheckpoint,
						{ ...secondCheckpoint, notes: [note], openCard: { ...openCard, writtenElements } },
					]);
				});
			});
		});

		describe('setOpenCardH5pElement', () => {
			describe('when the column has an open card', () => {
				const setup = async () => {
					const result = await setupColumn(true);
					const h5pElement = { elementIndex: 2, elementId: newId() };

					return { ...result, h5pElement };
				};

				it('should store the H5P element in the open card', async () => {
					const { id, columnIndex, openCard, firstCheckpoint, secondCheckpoint, h5pElement } = await setup();

					await repo.setOpenCardH5pElement(id, runningAttempt.attempts, columnIndex, h5pElement);

					const job = await repo.findById(id);
					expect(job?.checkpoints).toEqual([
						firstCheckpoint,
						{ ...secondCheckpoint, openCard: { ...openCard, h5pElement } },
					]);
				});
			});
		});

		describe('closeOpenCard', () => {
			describe('when the column has an open card', () => {
				const setup = () => setupColumn(true);

				it('should add the card to the checkpoint of the column, after its other cards, and remove the open card', async () => {
					const { id, columnIndex, cardId, firstCheckpoint, secondCheckpoint } = await setup();

					await repo.closeOpenCard(id, runningAttempt.attempts, columnIndex, cardId);

					const job = await repo.findById(id);
					expect(job?.checkpoints).toEqual([
						firstCheckpoint,
						{ ...secondCheckpoint, cardIds: [...secondCheckpoint.cardIds, cardId], openCard: undefined },
					]);
				});
			});
		});
	});

	describe('writes of an attempt', () => {
		describe.each([
			['setBoardId', (id: string, attempt: number) => repo.setBoardId(id, attempt, newId())],
			['resetBoard', (id: string, attempt: number) => repo.resetBoard(id, attempt)],
			['setPlan', (id: string, attempt: number) => repo.setPlan(id, attempt, plan)],
			['addColumnCheckpoint', (id: string, attempt: number) => repo.addColumnCheckpoint(id, attempt, newId())],
			[
				'setOpenCard',
				(id: string, attempt: number) =>
					repo.setOpenCard(id, attempt, 0, { cardId: newId(), elementIds: [], writtenElements: 0 }, []),
			],
			['setWrittenElements', (id: string, attempt: number) => repo.setWrittenElements(id, attempt, 0, 1, [])],
			[
				'setOpenCardH5pElement',
				(id: string, attempt: number) =>
					repo.setOpenCardH5pElement(id, attempt, 0, { elementIndex: 0, elementId: newId() }),
			],
			['closeOpenCard', (id: string, attempt: number) => repo.closeOpenCard(id, attempt, 0, newId())],
		])('%s', (_name, write) => {
			const setupJob = async (status: BoardImportJobStatus, attemptsOfJob: number) => {
				const boardId = new ObjectId();
				const columnId = new ObjectId();
				const entity = boardImportJobEntityFactory.build({
					status,
					attempts: attemptsOfJob,
					boardId,
					checkpoints: [{ columnId, cardIds: [] }],
				});
				await em.persist(entity).flush();
				em.clear();
				const expectedProps = {
					boardId: boardId.toHexString(),
					plan: undefined,
					checkpoints: [{ columnId: columnId.toHexString(), cardIds: [], notes: [] }],
				};

				return { id: entity.id, expectedProps };
			};

			const expectRejectedWithoutChange = async (
				id: string,
				attempt: number,
				expectedProps: Record<string, unknown>
			): Promise<void> => {
				const error: unknown = await write(id, attempt).catch((e: unknown) => e);

				const job = await repo.findById(id);
				expect(error).toBeInstanceOf(BoardImportJobRejectedError);
				expect(error).toMatchObject({ reason: BoardImportJobLogReason.OUTDATED_ATTEMPT });
				expect(job?.getProps()).toMatchObject(expectedProps);
			};

			describe('when the job is running in a later attempt', () => {
				const setup = async () => {
					const attemptsOfJob = 2;
					const attempt = 1;
					const { id, expectedProps } = await setupJob(BoardImportJobStatus.RUNNING, attemptsOfJob);

					return { id, attempt, expectedProps };
				};

				it('should reject the write and not change the job', async () => {
					const { id, attempt, expectedProps } = await setup();

					await expectRejectedWithoutChange(id, attempt, expectedProps);
				});
			});

			describe('when the job has an end status', () => {
				const setup = async () => {
					const attempt = 1;
					const { id, expectedProps } = await setupJob(BoardImportJobStatus.FAILED, attempt);

					return { id, attempt, expectedProps };
				};

				it('should reject the write and not change the job', async () => {
					const { id, attempt, expectedProps } = await setup();

					await expectRejectedWithoutChange(id, attempt, expectedProps);
				});
			});
		});
	});
});
