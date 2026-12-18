import { EntityManager, MikroORM, ObjectId } from '@mikro-orm/mongodb';
import { Test, type TestingModule } from '@nestjs/testing';
import { MongoMemoryDatabaseModule } from '@testing/database';
import { ConsentType } from '../domain/types';
import { ConsentVersionEntity, type ConsentVersionEntityProps } from '../entity';
import { ConsentVersionRepo } from './consent-version.repo';

describe(ConsentVersionRepo.name, () => {
	let module: TestingModule;
	let repo: ConsentVersionRepo;
	let em: EntityManager;

	beforeAll(async () => {
		module = await Test.createTestingModule({
			imports: [MongoMemoryDatabaseModule.forRoot({ entities: [ConsentVersionEntity] })],
			providers: [ConsentVersionRepo],
		}).compile();

		repo = module.get(ConsentVersionRepo);
		em = module.get(EntityManager);
	});

	afterAll(async () => {
		await module.close();
	});

	afterEach(async () => {
		await em.nativeDelete(ConsentVersionEntity, {});
	});

	const buildVersion = (props: Partial<ConsentVersionEntityProps> = {}): ConsentVersionEntity =>
		new ConsentVersionEntity({
			consentTypes: [ConsentType.PRIVACY],
			title: 'title',
			publishedAt: new Date('2025-01-01'),
			consentDataId: new ObjectId().toHexString(),
			...props,
		});

	describe('findVersionById', () => {
		describe('when the version exists', () => {
			const setup = async () => {
				const version = buildVersion();
				await em.persist(version).flush();
				em.clear();

				return { version };
			};

			it('should return it', async () => {
				const { version } = await setup();

				const result = await repo.findVersionById(version.id);

				expect(result?.id).toEqual(version.id);
				expect(result?.consentDataId).toEqual(version.consentDataId);
			});
		});

		describe('when the version does not exist', () => {
			it('should return null', async () => {
				const result = await repo.findVersionById(new ObjectId().toHexString());

				expect(result).toBeNull();
			});
		});
	});

	describe('findLatestBySchool', () => {
		describe('when the school has several versions', () => {
			const setup = async () => {
				const schoolId = new ObjectId().toHexString();
				const older = buildVersion({ schoolId, publishedAt: new Date('2024-01-01') });
				const latest = buildVersion({ schoolId, publishedAt: new Date('2025-01-01') });
				const otherSchool = buildVersion({
					schoolId: new ObjectId().toHexString(),
					publishedAt: new Date('2026-01-01'),
				});
				const instanceWide = buildVersion({ publishedAt: new Date('2026-01-01') });
				await em.persist([older, latest, otherSchool, instanceWide]).flush();
				em.clear();

				return { schoolId, latest };
			};

			it('should return the latest version of the school', async () => {
				const { schoolId, latest } = await setup();

				const result = await repo.findLatestBySchool(ConsentType.PRIVACY, schoolId);

				expect(result?.id).toEqual(latest.id);
				expect(result?.schoolId).toEqual(schoolId);
			});
		});

		describe('when the school only has versions of another type', () => {
			const setup = async () => {
				const schoolId = new ObjectId().toHexString();
				await em.persist(buildVersion({ schoolId, consentTypes: [ConsentType.TERMS_OF_USE] })).flush();
				em.clear();

				return { schoolId };
			};

			it('should return null', async () => {
				const { schoolId } = await setup();

				const result = await repo.findLatestBySchool(ConsentType.PRIVACY, schoolId);

				expect(result).toBeNull();
			});
		});

		describe('when a version has several types', () => {
			const setup = async () => {
				const schoolId = new ObjectId().toHexString();
				const single = buildVersion({ schoolId, publishedAt: new Date('2024-01-01') });
				const both = buildVersion({
					schoolId,
					consentTypes: [ConsentType.PRIVACY, ConsentType.TERMS_OF_USE],
					publishedAt: new Date('2025-01-01'),
				});
				await em.persist([single, both]).flush();
				em.clear();

				return { schoolId, single };
			};

			it('should ignore it (exact match of the types)', async () => {
				const { schoolId, single } = await setup();

				const privacy = await repo.findLatestBySchool(ConsentType.PRIVACY, schoolId);
				const termsOfUse = await repo.findLatestBySchool(ConsentType.TERMS_OF_USE, schoolId);

				expect(privacy?.id).toEqual(single.id);
				expect(termsOfUse).toBeNull();
			});
		});
	});

	describe('findLatestInstanceWide', () => {
		describe('when there are instance-wide and school versions', () => {
			const setup = async () => {
				const older = buildVersion({ publishedAt: new Date('2024-01-01') });
				const latest = buildVersion({ publishedAt: new Date('2025-01-01') });
				const schoolVersion = buildVersion({
					schoolId: new ObjectId().toHexString(),
					publishedAt: new Date('2026-01-01'),
				});
				await em.persist([older, latest, schoolVersion]).flush();
				em.clear();

				return { latest };
			};

			it('should return the latest instance-wide version', async () => {
				const { latest } = await setup();

				const result = await repo.findLatestInstanceWide(ConsentType.PRIVACY);

				expect(result?.id).toEqual(latest.id);
				expect(result?.schoolId).toBeUndefined();
			});
		});

		describe('when the version was stored without school id and document', () => {
			const setup = async () => {
				const { insertedId } = await em.getCollection('consentversions').insertOne({
					consentTypes: [ConsentType.PRIVACY],
					title: 'seed',
					consentText: 'text',
					publishedAt: new Date('2020-01-01'),
				});

				return { id: insertedId.toHexString() };
			};

			it('should return it without document id', async () => {
				const { id } = await setup();

				const result = await repo.findLatestInstanceWide(ConsentType.PRIVACY);

				expect(result?.id).toEqual(id);
				expect(result?.consentDataId).toBeUndefined();
			});
		});

		describe('when there is no instance-wide version', () => {
			it('should return null', async () => {
				const result = await repo.findLatestInstanceWide(ConsentType.TERMS_OF_USE);

				expect(result).toBeNull();
			});
		});
	});

	describe('indexes', () => {
		type IndexInfo = { name: string; key: Record<string, number> };

		const compoundKey = { schoolId: 1, consentTypes: 1, publishedAt: 1 };

		const getIndexKeys = async (): Promise<Record<string, number>[]> => {
			const indexes = (await em.getCollection('consentversions').listIndexes().toArray()) as IndexInfo[];

			return indexes.map((index) => index.key as Record<string, number>);
		};

		const ensureIndexes = async (): Promise<void> => {
			await module.get(MikroORM).getSchemaGenerator().ensureIndexes();
		};

		afterEach(async () => {
			await em.getCollection('consentversions').dropIndexes();
		});

		describe('when the indexes are synced', () => {
			it('should create the compound index for the lookup', async () => {
				await ensureIndexes();

				await expect(getIndexKeys()).resolves.toContainEqual(compoundKey);
			});
		});

		describe('when the former single field indexes already exist', () => {
			const setup = async () => {
				const collection = em.getCollection('consentversions');
				await collection.createIndex({ consentTypes: 1 }, { name: 'consentTypes_1' });
				await collection.createIndex({ schoolId: 1 }, { name: 'schoolId_1' });
				await collection.createIndex({ publishedAt: 1 }, { name: 'publishedAt_1' });
			};

			it('should create the compound index without dropping the existing ones', async () => {
				await setup();

				await ensureIndexes();

				const keys = await getIndexKeys();
				expect(keys).toContainEqual(compoundKey);
				expect(keys).toEqual(expect.arrayContaining([{ consentTypes: 1 }, { schoolId: 1 }, { publishedAt: 1 }]));
			});
		});

		describe('when the latest version is looked up', () => {
			const setup = async () => {
				await ensureIndexes();
				const schoolId = new ObjectId();
				const versions = Array.from({ length: 20 }, (_, index) =>
					buildVersion({
						schoolId: index % 2 ? schoolId.toHexString() : undefined,
						publishedAt: new Date(2020, 0, index + 1),
					})
				);
				await em.persist(versions).flush();
				em.clear();

				return { schoolId };
			};

			const winningIndexName = async (filter: Record<string, unknown>): Promise<string | undefined> => {
				const explanation = (await em
					.getCollection('consentversions')
					.find(filter)
					.sort({ publishedAt: -1 })
					.limit(1)
					.explain('queryPlanner')) as { queryPlanner: { winningPlan: unknown } };
				const plan = JSON.stringify(explanation.queryPlanner.winningPlan);
				const match = /"indexName":"([^"]+)"/.exec(plan);

				return match?.[1];
			};

			it('should use the compound index for the school and the instance-wide lookup', async () => {
				const { schoolId } = await setup();

				const forSchool = await winningIndexName({ consentTypes: [ConsentType.PRIVACY], schoolId });
				const instanceWide = await winningIndexName({
					consentTypes: [ConsentType.PRIVACY],
					schoolId: { $exists: false },
				});

				const indexes = (await em.getCollection('consentversions').listIndexes().toArray()) as IndexInfo[];
				const compoundIndexName = indexes.find((index) => JSON.stringify(index.key) === JSON.stringify(compoundKey))
					?.name as string;
				expect(compoundIndexName).toBeDefined();
				expect(forSchool).toBe(compoundIndexName);
				expect(instanceWide).toBe(compoundIndexName);
			});
		});
	});
});
