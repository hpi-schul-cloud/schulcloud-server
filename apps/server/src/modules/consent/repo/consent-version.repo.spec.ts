import { EntityManager, ObjectId } from '@mikro-orm/mongodb';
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

			it('should ignore it like the legacy service (exact match of the types)', async () => {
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

		describe('when the version was stored by the legacy service', () => {
			const setup = async () => {
				// the legacy service omits schoolId and consentDataId instead of storing null
				const { insertedId } = await em.getCollection('consentversions').insertOne({
					consentTypes: [ConsentType.PRIVACY],
					title: 'legacy',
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
});
