import { EntityManager } from '@mikro-orm/mongodb';
import { ServerTestModule } from '@modules/server';
import { HttpStatus, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { UserAndAccountTestFactory } from '@testing/factory/user-and-account.test.factory';
import { TestApiClient } from '@testing/test-api-client';
import { HelpDocumentEntity } from '../../entity';
import { type HelpDocumentListResponse } from '../dto';

describe('HelpDocuments Controller (API)', () => {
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
		testApiClient = new TestApiClient(app, 'help/documents');
	});

	beforeEach(async () => {
		await em.nativeDelete(HelpDocumentEntity, {});
	});

	afterAll(async () => {
		await app.close();
	});

	describe('GET /help/documents', () => {
		describe('when the user is not authenticated', () => {
			it('should return a 401 error', async () => {
				const response = await testApiClient.get();

				expect(response.status).toBe(HttpStatus.UNAUTHORIZED);
			});
		});

		describe('when help documents exist for the instance theme', () => {
			const setup = async () => {
				// the test environment runs with SC_THEME=default
				const themeDocument = new HelpDocumentEntity({
					theme: 'default',
					data: [
						{ title: 'Begleitmaterial', content: '<a href="https://example.com/a.pdf">A</a>' },
						{ title: 'Datenschutz', content: '<p>B</p>' },
					],
				});
				const otherThemeDocument = new HelpDocumentEntity({
					theme: 'brb',
					data: [{ title: 'Other theme', content: '<p>C</p>' }],
				});

				const { studentAccount, studentUser } = UserAndAccountTestFactory.buildStudent();
				await em.persist([themeDocument, otherThemeDocument, studentAccount, studentUser]).flush();
				em.clear();

				const loggedInClient = await testApiClient.login(studentAccount);

				return { loggedInClient };
			};

			it('should return the sections of the instance theme', async () => {
				const { loggedInClient } = await setup();

				const response = await loggedInClient.get();

				expect(response.status).toBe(HttpStatus.OK);
				expect(response.body as HelpDocumentListResponse).toEqual({
					data: [
						{ title: 'Begleitmaterial', content: '<a href="https://example.com/a.pdf">A</a>' },
						{ title: 'Datenschutz', content: '<p>B</p>' },
					],
				});
			});
		});

		describe('when no help documents exist for the instance theme', () => {
			const setup = async () => {
				const otherThemeDocument = new HelpDocumentEntity({
					theme: 'brb',
					data: [{ title: 'Other theme', content: '<p>C</p>' }],
				});

				const { teacherAccount, teacherUser } = UserAndAccountTestFactory.buildTeacher();
				await em.persist([otherThemeDocument, teacherAccount, teacherUser]).flush();
				em.clear();

				const loggedInClient = await testApiClient.login(teacherAccount);

				return { loggedInClient };
			};

			it('should return an empty list', async () => {
				const { loggedInClient } = await setup();

				const response = await loggedInClient.get();

				expect(response.status).toBe(HttpStatus.OK);
				expect(response.body as HelpDocumentListResponse).toEqual({ data: [] });
			});
		});
	});
});
