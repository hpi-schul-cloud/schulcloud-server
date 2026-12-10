import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { EtherpadClientAdapter } from '@infra/etherpad-client';
import { EntityManager } from '@mikro-orm/mongodb';
import { courseEntityFactory } from '@modules/course/testing';
import { ServerTestModule } from '@modules/server/server.app.module';
import { HttpStatus, type INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { cleanupCollections } from '@testing/cleanup-collections';
import { UserAndAccountTestFactory } from '@testing/factory/user-and-account.test.factory';
import { TestApiClient } from '@testing/test-api-client';
import { BoardExternalReferenceType, ContentElementType } from '../../domain';
import {
	cardEntityFactory,
	collaborativeTextEditorEntityFactory,
	columnBoardEntityFactory,
	columnEntityFactory,
} from '../../testing';
import { COLLABORATIVE_TEXT_EDITOR_HTML_MAX_LENGTH } from '../dto';

describe('content element update content of a collaborative text editor (api)', () => {
	let app: INestApplication;
	let em: EntityManager;
	let testApiClient: TestApiClient;
	let etherpadClientAdapter: DeepMocked<EtherpadClientAdapter>;

	beforeAll(async () => {
		const module: TestingModule = await Test.createTestingModule({
			imports: [ServerTestModule],
		})
			.overrideProvider(EtherpadClientAdapter)
			.useValue(createMock<EtherpadClientAdapter>())
			.compile();

		app = module.createNestApplication();
		await app.init();
		em = module.get(EntityManager);
		etherpadClientAdapter = module.get(EtherpadClientAdapter);
		testApiClient = new TestApiClient(app, 'elements');
	});

	afterAll(async () => {
		await app.close();
	});

	beforeEach(async () => {
		await cleanupCollections(em);
	});

	afterEach(() => {
		jest.resetAllMocks();
	});

	const setupElement = async (isTeacherOfCourse: boolean) => {
		const { teacherAccount, teacherUser } = UserAndAccountTestFactory.buildTeacher();
		const course = courseEntityFactory.build({
			school: teacherUser.school,
			teachers: isTeacherOfCourse ? [teacherUser] : [],
		});
		await em.persist([teacherUser, course]).flush();

		const columnBoardNode = columnBoardEntityFactory.build({
			context: { id: course.id, type: BoardExternalReferenceType.Course },
		});
		const column = columnEntityFactory.withParent(columnBoardNode).build();
		const card = cardEntityFactory.withParent(column).build();
		const element = collaborativeTextEditorEntityFactory.withParent(card).build();
		await em.persist([teacherAccount, columnBoardNode, column, card, element]).flush();
		em.clear();

		const loggedInClient = await testApiClient.login(teacherAccount);
		const groupId = 'groupId';
		const html = '<strong>content</strong> of the editor';

		return { loggedInClient, element, groupId, html };
	};

	describe('when the editor has no pad', () => {
		const setup = async () => {
			const { loggedInClient, element, groupId, html } = await setupElement(true);
			const padId = 'padId';

			etherpadClientAdapter.getOrCreateGroupId.mockResolvedValueOnce(groupId);
			etherpadClientAdapter.createEtherpad.mockResolvedValueOnce(padId);

			return { loggedInClient, element, groupId, html, padId };
		};

		it('should return status 200 and create the pad with the HTML', async () => {
			const { loggedInClient, element, groupId, html, padId } = await setup();

			const response = await loggedInClient.patch(`${element.id}/content`, {
				data: { content: { html }, type: ContentElementType.COLLABORATIVE_TEXT_EDITOR },
			});

			expect(response.statusCode).toEqual(HttpStatus.OK);
			expect(etherpadClientAdapter.createEtherpad).toHaveBeenCalledWith(groupId, element.id);
			expect(etherpadClientAdapter.setHtml).toHaveBeenCalledWith(padId, html);
		});
	});

	describe('when the editor has a pad', () => {
		const setup = async () => {
			const { loggedInClient, element, groupId, html } = await setupElement(true);

			etherpadClientAdapter.getOrCreateGroupId.mockResolvedValueOnce(groupId);
			etherpadClientAdapter.createEtherpad.mockResolvedValueOnce(undefined);

			return { loggedInClient, element, html };
		};

		it('should return status 409', async () => {
			const { loggedInClient, element, html } = await setup();

			const response = await loggedInClient.patch(`${element.id}/content`, {
				data: { content: { html }, type: ContentElementType.COLLABORATIVE_TEXT_EDITOR },
			});

			expect(response.statusCode).toEqual(HttpStatus.CONFLICT);
		});
	});

	describe('when the content has no HTML', () => {
		const setup = async () => {
			const { loggedInClient, element } = await setupElement(true);

			return { loggedInClient, element };
		};

		it('should return status 200 and create no pad', async () => {
			const { loggedInClient, element } = await setup();

			const response = await loggedInClient.patch(`${element.id}/content`, {
				data: { content: {}, type: ContentElementType.COLLABORATIVE_TEXT_EDITOR },
			});

			expect(response.statusCode).toEqual(HttpStatus.OK);
			expect(etherpadClientAdapter.createEtherpad).not.toHaveBeenCalled();
		});
	});

	describe('when the HTML is null', () => {
		const setup = async () => {
			const { loggedInClient, element } = await setupElement(true);

			return { loggedInClient, element };
		};

		it('should return status 400 and create no pad', async () => {
			const { loggedInClient, element } = await setup();

			const response = await loggedInClient.patch(`${element.id}/content`, {
				data: { content: { html: null }, type: ContentElementType.COLLABORATIVE_TEXT_EDITOR },
			});

			expect(response.statusCode).toEqual(HttpStatus.BAD_REQUEST);
			expect(etherpadClientAdapter.createEtherpad).not.toHaveBeenCalled();
		});
	});

	describe('when the HTML is longer than the limit', () => {
		const setup = async () => {
			const { loggedInClient, element } = await setupElement(true);
			const html = 'a'.repeat(COLLABORATIVE_TEXT_EDITOR_HTML_MAX_LENGTH + 1);

			return { loggedInClient, element, html };
		};

		it('should return status 400 and create no pad', async () => {
			const { loggedInClient, element, html } = await setup();

			const response = await loggedInClient.patch(`${element.id}/content`, {
				data: { content: { html }, type: ContentElementType.COLLABORATIVE_TEXT_EDITOR },
			});

			expect(response.statusCode).toEqual(HttpStatus.BAD_REQUEST);
			expect(etherpadClientAdapter.createEtherpad).not.toHaveBeenCalled();
		});
	});

	describe('when the user must not edit the board', () => {
		const setup = async () => {
			const { loggedInClient, element, html } = await setupElement(false);

			return { loggedInClient, element, html };
		};

		it('should return status 403 and create no pad', async () => {
			const { loggedInClient, element, html } = await setup();

			const response = await loggedInClient.patch(`${element.id}/content`, {
				data: { content: { html }, type: ContentElementType.COLLABORATIVE_TEXT_EDITOR },
			});

			expect(response.statusCode).toEqual(HttpStatus.FORBIDDEN);
			expect(etherpadClientAdapter.createEtherpad).not.toHaveBeenCalled();
		});
	});
});
