import { EntityManager } from '@mikro-orm/mongodb';
import { ServerTestModule } from '@modules/server/server.app.module';
import { HttpStatus, type INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { cleanupCollections } from '@testing/cleanup-collections';
import { UserAndAccountTestFactory } from '@testing/factory/user-and-account.test.factory';
import { TestApiClient } from '@testing/test-api-client';
import { BoardCollaborationTicketService } from '../../ticket';

describe('board collaboration ticket (api)', () => {
	let app: INestApplication;
	let em: EntityManager;
	let testApiClient: TestApiClient;

	beforeAll(async () => {
		const module: TestingModule = await Test.createTestingModule({
			imports: [ServerTestModule],
		}).compile();

		app = module.createNestApplication();
		await app.init();
		em = module.get(EntityManager);
		testApiClient = new TestApiClient(app, 'board-collaboration-tickets');
	});

	afterAll(async () => {
		await app.close();
	});

	beforeEach(async () => {
		await cleanupCollections(em);
	});

	describe('when user is logged in', () => {
		const setup = async () => {
			const { teacherAccount, teacherUser } = UserAndAccountTestFactory.buildTeacher();
			await em.persist([teacherAccount, teacherUser]).flush();
			em.clear();

			const loggedInClient = await testApiClient.login(teacherAccount);
			const jwt = loggedInClient.getAuthHeader().replace('Bearer ', '');

			return { loggedInClient, jwt };
		};

		it('should return a ticket that resolves to the jwt of the user', async () => {
			const { loggedInClient, jwt } = await setup();

			const response = await loggedInClient.post();

			expect(response.status).toBe(HttpStatus.CREATED);
			const { ticket } = response.body as { ticket: string };
			await expect(app.get(BoardCollaborationTicketService).redeemTicket(ticket)).resolves.toBe(jwt);
		});
	});

	describe('when user is not logged in', () => {
		it('should return unauthorized', async () => {
			const response = await testApiClient.post();

			expect(response.status).toBe(HttpStatus.UNAUTHORIZED);
		});
	});
});
