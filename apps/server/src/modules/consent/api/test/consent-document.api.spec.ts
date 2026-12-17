import { EntityManager, ObjectId } from '@mikro-orm/mongodb';
import { ServerTestModule } from '@modules/server';
import { HttpStatus, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { UserAndAccountTestFactory } from '@testing/factory/user-and-account.test.factory';
import { TestApiClient } from '@testing/test-api-client';
import { ConsentType } from '../../domain';
import { Base64FileEntity, ConsentVersionEntity, type ConsentVersionEntityProps } from '../../entity';
import { type LatestConsentDocumentResponse } from '../dto';

describe('ConsentDocument Controller (API)', () => {
	let app: INestApplication;
	let em: EntityManager;
	let testApiClient: TestApiClient;

	beforeAll(async () => {
		const moduleFixture = await Test.createTestingModule({
			imports: [ServerTestModule],
		}).compile();

		app = moduleFixture.createNestApplication();
		await app.init();
		em = app.get(EntityManager);
		testApiClient = new TestApiClient(app, 'consent-documents');
	});

	beforeEach(async () => {
		await em.nativeDelete(ConsentVersionEntity, {});
		await em.nativeDelete(Base64FileEntity, {});
	});

	afterAll(async () => {
		await app.close();
	});

	const withId = <T extends { _id: ObjectId; id: string }>(entity: T): T => {
		const id = new ObjectId();

		return Object.assign(entity, { _id: id, id: id.toHexString() });
	};

	/** persists a version with its file, call em.flush() afterwards */
	const createVersion = (
		props: Partial<ConsentVersionEntityProps> = {},
		data = 'data:application/pdf;base64,AAAA'
	): { version: ConsentVersionEntity; file: Base64FileEntity } => {
		const file = withId(
			new Base64FileEntity({ data, filename: 'Privacy Policy', filetype: 'pdf', schoolId: props.schoolId })
		);
		const version = withId(
			new ConsentVersionEntity({
				consentTypes: [ConsentType.PRIVACY],
				title: 'title',
				publishedAt: new Date('2025-01-01'),
				consentDataId: file.id,
				...props,
			})
		);
		em.persist([file, version]);

		return { version, file };
	};

	describe('GET /consent-documents/latest', () => {
		describe('when the school has a document', () => {
			const setup = async () => {
				const schoolId = new ObjectId().toHexString();
				const instance = createVersion({ publishedAt: new Date('2026-01-01') }, 'data:application/pdf;base64,INSTANCE');
				createVersion({ schoolId, publishedAt: new Date('2024-01-01') }, 'data:application/pdf;base64,OLD');
				const latest = createVersion(
					{ schoolId, publishedAt: new Date('2025-01-01') },
					'data:application/pdf;base64,SCHOOL'
				);
				await em.flush();
				em.clear();

				return { schoolId, instance, latest };
			};

			it('should return the latest school document', async () => {
				const { schoolId, latest } = await setup();

				const response = await testApiClient.get('latest').query({ consentType: ConsentType.PRIVACY, schoolId });

				expect(response.status).toBe(HttpStatus.OK);
				expect(response.body as LatestConsentDocumentResponse).toEqual({
					document: {
						id: latest.version.id,
						title: 'title',
						publishedAt: '2025-01-01T00:00:00.000Z',
						isSchoolDocument: true,
					},
				});
			});

			it('should not return it without school id', async () => {
				const { instance } = await setup();

				const response = await testApiClient.get('latest').query({ consentType: ConsentType.PRIVACY });

				expect(response.status).toBe(HttpStatus.OK);
				expect((response.body as LatestConsentDocumentResponse).document).toEqual(
					expect.objectContaining({ id: instance.version.id, isSchoolDocument: false })
				);
			});

			it('should not return it for another school', async () => {
				const { instance } = await setup();

				const response = await testApiClient
					.get('latest')
					.query({ consentType: ConsentType.PRIVACY, schoolId: new ObjectId().toHexString() });

				expect((response.body as LatestConsentDocumentResponse).document).toEqual(
					expect.objectContaining({ id: instance.version.id, isSchoolDocument: false })
				);
			});

			it('should not return it for another type', async () => {
				const { schoolId } = await setup();

				const response = await testApiClient.get('latest').query({ consentType: ConsentType.TERMS_OF_USE, schoolId });

				expect(response.status).toBe(HttpStatus.OK);
				expect(response.body).toEqual({ document: null });
			});
		});

		describe('when the latest school version has no document', () => {
			const setup = async () => {
				const schoolId = new ObjectId().toHexString();
				createVersion({ publishedAt: new Date('2024-01-01') });
				createVersion({ schoolId, publishedAt: new Date('2024-01-01') });
				em.persist(
					new ConsentVersionEntity({
						consentTypes: [ConsentType.PRIVACY],
						title: 'text only',
						publishedAt: new Date('2025-01-01'),
						schoolId,
					})
				);
				await em.flush();
				em.clear();

				return { schoolId };
			};

			it('should return no document, also not the older or the instance-wide one', async () => {
				const { schoolId } = await setup();

				const response = await testApiClient.get('latest').query({ consentType: ConsentType.PRIVACY, schoolId });

				expect(response.status).toBe(HttpStatus.OK);
				expect(response.body).toEqual({ document: null });
			});
		});

		describe('when the latest instance-wide version has no document', () => {
			const setup = async () => {
				createVersion({ publishedAt: new Date('2024-01-01') });
				// stored like the seed data of the legacy service: no school id and no document
				await em.getCollection('consentversions').insertOne({
					consentTypes: [ConsentType.PRIVACY],
					title: 'seed',
					consentText: 'text',
					publishedAt: new Date('2025-01-01'),
				});
				await em.flush();
				em.clear();
			};

			it('should return no document', async () => {
				await setup();

				const response = await testApiClient
					.get('latest')
					.query({ consentType: ConsentType.PRIVACY, schoolId: new ObjectId().toHexString() });

				expect(response.status).toBe(HttpStatus.OK);
				expect(response.body).toEqual({ document: null });
			});
		});

		describe('when the file of the latest version was deleted', () => {
			const setup = async () => {
				const { file } = createVersion();
				await em.flush();
				await em.nativeDelete(Base64FileEntity, { id: file.id });
				em.clear();
			};

			it('should return no document', async () => {
				await setup();

				const response = await testApiClient.get('latest').query({ consentType: ConsentType.PRIVACY });

				expect(response.status).toBe(HttpStatus.OK);
				expect(response.body).toEqual({ document: null });
			});
		});

		describe('when there is no version', () => {
			it('should return no document', async () => {
				const response = await testApiClient.get('latest').query({ consentType: ConsentType.TERMS_OF_USE });

				expect(response.status).toBe(HttpStatus.OK);
				expect(response.body).toEqual({ document: null });
			});
		});

		describe('when the user is logged in', () => {
			const setup = async () => {
				const { teacherAccount, teacherUser } = UserAndAccountTestFactory.buildTeacher();
				const { version } = createVersion({ schoolId: teacherUser.school.id });
				await em.persist([teacherAccount, teacherUser]).flush();
				em.clear();

				const loggedInClient = await testApiClient.login(teacherAccount);

				return { loggedInClient, schoolId: teacherUser.school.id, version };
			};

			it('should return the document like for anonymous users', async () => {
				const { loggedInClient, schoolId, version } = await setup();

				const response = await loggedInClient.get('latest').query({ consentType: ConsentType.PRIVACY, schoolId });

				expect(response.status).toBe(HttpStatus.OK);
				expect((response.body as LatestConsentDocumentResponse).document).toEqual(
					expect.objectContaining({ id: version.id, isSchoolDocument: true })
				);
			});
		});

		describe('when the params are invalid', () => {
			it('should return 400 without consent type', async () => {
				const response = await testApiClient.get('latest');

				expect(response.status).toBe(HttpStatus.BAD_REQUEST);
			});

			it('should return 400 for an unknown consent type', async () => {
				const response = await testApiClient.get('latest').query({ consentType: 'foo' });

				expect(response.status).toBe(HttpStatus.BAD_REQUEST);
			});

			it('should return 400 for an invalid school id', async () => {
				const response = await testApiClient.get('latest').query({ consentType: ConsentType.PRIVACY, schoolId: 'abc' });

				expect(response.status).toBe(HttpStatus.BAD_REQUEST);
			});
		});
	});

	describe('GET /consent-documents/:consentVersionId/file', () => {
		const pdf = Buffer.from('%PDF-1.4 test');

		describe('when the version has a document', () => {
			const setup = async () => {
				const { version } = createVersion({}, `data:application/pdf;base64,${pdf.toString('base64')}`);
				await em.flush();
				em.clear();

				return { version };
			};

			it('should return the pdf inline with the given file name', async () => {
				const { version } = await setup();

				const response = await testApiClient
					.get(`${version.id}/file`)
					.query({ fileName: 'Datenschutzerklärung der Schule.pdf' })
					.buffer(true)
					.parse((res, callback) => {
						const chunks: Buffer[] = [];
						res.on('data', (chunk: Buffer) => chunks.push(chunk));
						res.on('end', () => callback(null, Buffer.concat(chunks)));
					});

				expect(response.status).toBe(HttpStatus.OK);
				expect(response.headers['content-type']).toBe('application/pdf');
				const encoded = encodeURIComponent('Datenschutzerklärung der Schule.pdf');
				expect(response.headers['content-disposition']).toBe(
					`inline; filename="${encoded}"; filename*=UTF-8''${encoded}`
				);
				expect(response.body).toEqual(pdf);
			});

			it('should use the title of the version without file name', async () => {
				const { version } = await setup();

				const response = await testApiClient.get(`${version.id}/file`);

				expect(response.status).toBe(HttpStatus.OK);
				expect(response.headers['content-disposition']).toContain(`filename="${encodeURIComponent('title.pdf')}"`);
			});

			it('should work for logged in users as well', async () => {
				const { version } = await setup();
				const { teacherAccount, teacherUser } = UserAndAccountTestFactory.buildTeacher();
				await em.persist([teacherAccount, teacherUser]).flush();
				const loggedInClient = await testApiClient.login(teacherAccount);

				const response = await loggedInClient.get(`${version.id}/file`);

				expect(response.status).toBe(HttpStatus.OK);
			});
		});

		describe('when the version has no document', () => {
			const setup = async () => {
				const version = new ConsentVersionEntity({
					consentTypes: [ConsentType.PRIVACY],
					title: 'text only',
					publishedAt: new Date('2025-01-01'),
				});
				await em.persist(version).flush();
				em.clear();

				return { version };
			};

			it('should return 404', async () => {
				const { version } = await setup();

				const response = await testApiClient.get(`${version.id}/file`);

				expect(response.status).toBe(HttpStatus.NOT_FOUND);
			});
		});

		describe('when the file is a data url without content', () => {
			const setup = async () => {
				const { version } = createVersion({}, 'data:application/pdf;base64,');
				await em.flush();
				em.clear();

				return { version };
			};

			it('should return 404 instead of an empty pdf', async () => {
				const { version } = await setup();

				const response = await testApiClient.get(`${version.id}/file`);

				expect(response.status).toBe(HttpStatus.NOT_FOUND);
			});

			it('should not return it as latest document', async () => {
				await setup();

				const response = await testApiClient.get('latest').query({ consentType: ConsentType.PRIVACY });

				expect(response.body).toEqual({ document: null });
			});
		});

		describe('when the file was deleted', () => {
			const setup = async () => {
				const { version, file } = createVersion();
				await em.flush();
				await em.nativeDelete(Base64FileEntity, { id: file.id });
				em.clear();

				return { version };
			};

			it('should return 404', async () => {
				const { version } = await setup();

				const response = await testApiClient.get(`${version.id}/file`);

				expect(response.status).toBe(HttpStatus.NOT_FOUND);
			});
		});

		describe('when the version does not exist', () => {
			it('should return 404', async () => {
				const response = await testApiClient.get(`${new ObjectId().toHexString()}/file`);

				expect(response.status).toBe(HttpStatus.NOT_FOUND);
			});
		});

		describe('when the params are invalid', () => {
			it('should return 400 for an invalid id', async () => {
				const response = await testApiClient.get('abc/file');

				expect(response.status).toBe(HttpStatus.BAD_REQUEST);
			});

			it('should return 400 for a too long file name', async () => {
				const response = await testApiClient
					.get(`${new ObjectId().toHexString()}/file`)
					.query({ fileName: 'a'.repeat(101) });

				expect(response.status).toBe(HttpStatus.BAD_REQUEST);
			});
		});
	});
});
