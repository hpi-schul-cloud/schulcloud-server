import { EntityManager, ObjectId } from '@mikro-orm/mongodb';
import { Test, type TestingModule } from '@nestjs/testing';
import { MongoMemoryDatabaseModule } from '@testing/database';
import { Base64FileEntity } from '../entity';
import { Base64FileRepo } from './base64-file.repo';

describe(Base64FileRepo.name, () => {
	let module: TestingModule;
	let repo: Base64FileRepo;
	let em: EntityManager;

	beforeAll(async () => {
		module = await Test.createTestingModule({
			imports: [MongoMemoryDatabaseModule.forRoot({ entities: [Base64FileEntity] })],
			providers: [Base64FileRepo],
		}).compile();

		repo = module.get(Base64FileRepo);
		em = module.get(EntityManager);
	});

	afterAll(async () => {
		await module.close();
	});

	afterEach(async () => {
		await em.nativeDelete(Base64FileEntity, {});
	});

	describe('findFileById', () => {
		describe('when the file exists', () => {
			const setup = async () => {
				const schoolId = new ObjectId().toHexString();
				const file = new Base64FileEntity({
					data: 'data:application/pdf;base64,AAAA',
					filename: 'Privacy Policy',
					filetype: 'pdf',
					schoolId,
				});
				await em.persist(file).flush();
				em.clear();

				return { file, schoolId };
			};

			it('should return the file', async () => {
				const { file, schoolId } = await setup();

				const result = await repo.findFileById(file.id);

				expect(result).toEqual(
					expect.objectContaining({
						id: file.id,
						data: 'data:application/pdf;base64,AAAA',
						filename: 'Privacy Policy',
						filetype: 'pdf',
					})
				);
				expect(result?.schoolId).toEqual(schoolId);
			});
		});

		describe('when the file does not exist', () => {
			it('should return null', async () => {
				const result = await repo.findFileById(new ObjectId().toHexString());

				expect(result).toBeNull();
			});
		});
	});

	describe('hasData', () => {
		const setup = async () => {
			const dataUrl = new Base64FileEntity({ data: 'data:application/pdf;base64,AAAA', filename: 'a' });
			const plainBase64 = new Base64FileEntity({ data: 'AAAA', filename: 'b' });
			const empty = new Base64FileEntity({ data: '', filename: 'c' });
			const headerOnly = new Base64FileEntity({ data: 'data:application/pdf;base64,', filename: 'd' });
			await em.persist([dataUrl, plainBase64, empty, headerOnly]).flush();
			const collection = em.getCollection('base64files');
			const { insertedId: withoutData } = await collection.insertOne({ filename: 'e' });
			const { insertedId: nullData } = await collection.insertOne({ filename: 'f', data: null });
			em.clear();

			return {
				dataUrl,
				plainBase64,
				empty,
				headerOnly,
				withoutData: withoutData.toHexString(),
				nullData: nullData.toHexString(),
			};
		};

		it('should be true for a data url and for plain base64 with content', async () => {
			const { dataUrl, plainBase64 } = await setup();

			await expect(repo.hasData(dataUrl.id)).resolves.toBe(true);
			await expect(repo.hasData(plainBase64.id)).resolves.toBe(true);
		});

		it('should be false for empty, header-only, null and missing data and a missing file', async () => {
			const { empty, headerOnly, withoutData, nullData } = await setup();

			await expect(repo.hasData(empty.id)).resolves.toBe(false);
			await expect(repo.hasData(headerOnly.id)).resolves.toBe(false);
			await expect(repo.hasData(nullData)).resolves.toBe(false);
			await expect(repo.hasData(withoutData)).resolves.toBe(false);
			await expect(repo.hasData(new ObjectId().toHexString())).resolves.toBe(false);
		});
	});
});
