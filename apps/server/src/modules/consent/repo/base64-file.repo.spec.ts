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
});
