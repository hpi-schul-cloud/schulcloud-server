import { ConfigurationModule } from '@infra/configuration';
import { MongoIoAdapter, type Socket as ServerSocket } from '@infra/socketio';
import { EntityManager } from '@mikro-orm/mongodb';
import { courseEntityFactory } from '@modules/course/testing';
import { schoolEntityFactory } from '@modules/school/testing';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { InputFormat } from '@shared/domain/types/input-format.types';
import { cleanupCollections } from '@testing/cleanup-collections';
import { UserAndAccountTestFactory } from '@testing/factory/user-and-account.test.factory';
import { TestApiClient } from '@testing/test-api-client';
import { TEST_JWT_CONFIG_TOKEN, TestJwtModuleConfig } from '@testing/test-jwt-module.config';
import { type Socket } from 'socket.io-client';
import { BoardCollaborationTestModule } from '../../board-collaboration.app.module';
import { MetricsService } from '../../metrics/metrics.service';
import {
	BoardExternalReferenceType,
	BoardLayout,
	type CardProps,
	Colors,
	type ColumnProps,
	ContentElementType,
} from '../../domain';
import {
	cardEntityFactory,
	columnBoardEntityFactory,
	columnEntityFactory,
	getSocketApiClient,
	richTextElementEntityFactory,
	waitForEvent,
} from '../../testing';
import { BoardCollaborationTicketService } from '../../ticket';
import { CardUc } from '../../uc/card.uc';
import { ElementUc } from '../../uc/element.uc';
import { BoardCollaborationGateway } from '../board-collaboration.gateway';

describe(BoardCollaborationGateway.name, () => {
	let app: INestApplication;
	let ioClient: Socket;
	let unauthorizedIoClient: Socket;
	let em: EntityManager;
	let testApiClient: TestApiClient;
	let jwtConfig: TestJwtModuleConfig;

	beforeAll(async () => {
		const testingModule = await Test.createTestingModule({
			imports: [BoardCollaborationTestModule, ConfigurationModule.register(TEST_JWT_CONFIG_TOKEN, TestJwtModuleConfig)],
		}).compile();
		app = testingModule.createNestApplication();

		em = app.get(EntityManager);

		// @ts-expect-error We need access to in memory mongo url for socket io adapter, this is not available in the orm config factory
		// eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
		const dbUrl: string = em.getConnection().getClient().s.url;
		const mongoIoAdapter = new MongoIoAdapter(app);
		// @ts-expect-error test
		await mongoIoAdapter.connectToMongoDb({
			dbUrl,
		});
		app.useWebSocketAdapter(mongoIoAdapter);
		await app.init();

		await app.listen(0);
		testApiClient = new TestApiClient(app, '/boards');
		jwtConfig = app.get(TEST_JWT_CONFIG_TOKEN);
	});

	afterAll(async () => {
		ioClient.disconnect();
		unauthorizedIoClient.disconnect();
		await app.close();
	});

	const setup = async () => {
		await cleanupCollections(em);
		const school = schoolEntityFactory.build();
		const { teacherUser, teacherAccount } = UserAndAccountTestFactory.buildTeacher({ school });
		const { studentUser, studentAccount } = UserAndAccountTestFactory.buildStudent({ school });

		const course = courseEntityFactory.build({ school: school, teachers: [teacherUser] });
		await em.persist([teacherUser, teacherAccount, studentUser, studentAccount, course]).flush();

		const teacherLoggedInClient = await testApiClient.loginByUser(teacherAccount, teacherUser, jwtConfig);
		const teacherAuthJwt = teacherLoggedInClient.getAuthHeader().replace('Bearer ', '');

		const studentLoggedInClient = await testApiClient.loginByUser(studentAccount, studentUser, jwtConfig);
		const studentAuthJwt = studentLoggedInClient.getAuthHeader().replace('Bearer ', '');

		ioClient = await getSocketApiClient(app, teacherAuthJwt);
		unauthorizedIoClient = await getSocketApiClient(app, studentAuthJwt);

		const columnBoardNode = columnBoardEntityFactory.buildWithId({
			context: { id: course.id, type: BoardExternalReferenceType.Course },
		});

		const columnNode = columnEntityFactory.withParent(columnBoardNode).build();
		const columnNode2 = columnEntityFactory.withParent(columnBoardNode).build();

		const cardNodes = [
			cardEntityFactory.withParent(columnNode).build(),
			cardEntityFactory.withParent(columnNode).build(),
		];
		const elementNodes = richTextElementEntityFactory.withParent(cardNodes[0]).buildList(3);

		await em.persist([columnBoardNode, columnNode, columnNode2, ...cardNodes, ...elementNodes]).flush();

		em.clear();

		return { columnBoardNode, columnNode, columnNode2, cardNodes, elementNodes, teacherAuthJwt };
	};

	describe('origin validation', () => {
		it('should reject a connection attempt from an unknown origin', async () => {
			const { teacherAuthJwt } = await setup();

			const maliciousClient = await getSocketApiClient(app, teacherAuthJwt, 'https://evil.example');

			try {
				const error = await waitForEvent(maliciousClient, 'connect_error');

				expect(error).toBeDefined();
			} finally {
				maliciousClient.disconnect();
			}
		});

		it('should accept a connection without an Origin header, as browsers omit it on same-origin GET request', async () => {
			const { teacherAuthJwt } = await setup();

			const sameOriginClient = await getSocketApiClient(app, teacherAuthJwt, null);

			const connectedSocket = await new Promise<unknown>((resolve, reject) => {
				sameOriginClient.on('connect', () => resolve(sameOriginClient));
				sameOriginClient.on('connect_error', reject);
			});

			expect(connectedSocket).toBeDefined();

			sameOriginClient.disconnect();
		});
	});

	describe('ticket authentication', () => {
		const waitForConnectResult = (client: Socket): Promise<'connect' | 'connect_error'> =>
			new Promise((resolve) => {
				client.on('connect', () => resolve('connect'));
				client.on('connect_error', () => resolve('connect_error'));
			});

		it('should authenticate a connection without jwt cookie by a redeemed ticket', async () => {
			const { columnBoardNode, teacherAuthJwt } = await setup();
			const ticket = await app.get(BoardCollaborationTicketService).createTicket(teacherAuthJwt);

			const ticketClient = await getSocketApiClient(app, undefined, undefined, { ticket });

			try {
				ticketClient.emit('fetch-board-request', { boardId: columnBoardNode.id });
				const success = await waitForEvent(ticketClient, 'fetch-board-success');

				expect(success).toEqual(expect.objectContaining({ id: columnBoardNode.id }));
			} finally {
				ticketClient.disconnect();
			}
		});

		it('should reject a second connection with an already redeemed ticket', async () => {
			const { teacherAuthJwt } = await setup();
			const ticket = await app.get(BoardCollaborationTicketService).createTicket(teacherAuthJwt);

			const firstClient = await getSocketApiClient(app, undefined, undefined, { ticket });
			const firstResult = await waitForConnectResult(firstClient);
			const secondClient = await getSocketApiClient(app, undefined, undefined, { ticket });
			const secondResult = await waitForConnectResult(secondClient);

			firstClient.disconnect();
			secondClient.disconnect();
			expect(firstResult).toBe('connect');
			expect(secondResult).toBe('connect_error');
		});

		it('should reject a connection with an unknown ticket even if a valid jwt cookie is sent', async () => {
			const { teacherAuthJwt } = await setup();

			const client = await getSocketApiClient(app, teacherAuthJwt, undefined, { ticket: 'a'.repeat(43) });
			const result = await waitForConnectResult(client);

			client.disconnect();
			expect(result).toBe('connect_error');
		});
	});

	describe('connection metrics', () => {
		it('should start tracking a socket when its authenticated user becomes available after connect', () => {
			const gateway = app.get(BoardCollaborationGateway);
			const metricsService = app.get(MetricsService);
			const incrementSpy = jest.spyOn(metricsService, 'incrementSchoolConnectionCount');
			const decrementSpy = jest.spyOn(metricsService, 'decrementSchoolConnectionCount');
			const socket = {
				id: 'late-auth-metrics-test-socket',
				handshake: { user: undefined },
			} as unknown as ServerSocket;

			gateway.handleConnection(socket);
			socket.handshake.user = { schoolId: 'metrics-test-school' } as NonNullable<ServerSocket['handshake']['user']>;
			gateway['getCurrentUser'](socket);
			gateway['getCurrentUser'](socket);
			socket.handshake.user = undefined;
			gateway.handleDisconnect(socket);

			expect(incrementSpy).toHaveBeenCalledTimes(1);
			expect(incrementSpy).toHaveBeenCalledWith('metrics-test-school');
			expect(decrementSpy).toHaveBeenCalledTimes(1);
			expect(decrementSpy).toHaveBeenCalledWith('metrics-test-school');
			incrementSpy.mockRestore();
			decrementSpy.mockRestore();
		});

		it('should decrement the school recorded at connect when handshake user is unavailable at disconnect', () => {
			const gateway = app.get(BoardCollaborationGateway);
			const metricsService = app.get(MetricsService);
			const incrementSpy = jest.spyOn(metricsService, 'incrementSchoolConnectionCount');
			const decrementSpy = jest.spyOn(metricsService, 'decrementSchoolConnectionCount');
			const socket = {
				id: 'metrics-test-socket',
				handshake: { user: { schoolId: 'metrics-test-school' } },
			} as unknown as ServerSocket;

			gateway.handleConnection(socket);
			socket.handshake.user = undefined;
			gateway.handleDisconnect(socket);

			expect(incrementSpy).toHaveBeenCalledWith('metrics-test-school');
			expect(decrementSpy).toHaveBeenCalledWith('metrics-test-school');
			incrementSpy.mockRestore();
			decrementSpy.mockRestore();
		});

		it('should not decrement a school for an untracked socket', () => {
			const gateway = app.get(BoardCollaborationGateway);
			const metricsService = app.get(MetricsService);
			const decrementSpy = jest.spyOn(metricsService, 'decrementSchoolConnectionCount');
			const socket = {
				id: 'untracked-metrics-test-socket',
				handshake: { user: undefined },
			} as unknown as ServerSocket;

			gateway.handleDisconnect(socket);

			expect(decrementSpy).not.toHaveBeenCalled();
			decrementSpy.mockRestore();
		});
	});

	describe('validation errors', () => {
		it('should answer with failure', async () => {
			await setup();
			ioClient.emit('create-card-request', { columnId: 'invalid' });

			const failure = await waitForEvent(ioClient, 'exception');

			expect(failure).toBeDefined();
		});
	});

	describe('create card', () => {
		describe('when column exists', () => {
			it('should answer with new card', async () => {
				const { columnNode } = await setup();

				ioClient.emit('create-card-request', { columnId: columnNode.id });
				const success = (await waitForEvent(ioClient, 'create-card-success')) as {
					columnId: string;
					newCard: CardProps;
				};

				expect(Object.keys(success)).toEqual(expect.arrayContaining(['columnId', 'newCard']));
			});

			it('should answer with new card at the given position', async () => {
				const { columnNode } = await setup();

				ioClient.emit('create-card-request', { columnId: columnNode.id, position: 0 });
				const success = (await waitForEvent(ioClient, 'create-card-success')) as {
					columnId: string;
					position: number;
					newCard: CardProps;
				};

				expect(success).toEqual(expect.objectContaining({ columnId: columnNode.id, position: 0 }));
				expect(success.newCard).toBeDefined();
			});
		});

		describe('when user is not authorized', () => {
			it('should answer with failure', async () => {
				const { columnNode } = await setup();

				unauthorizedIoClient.emit('create-card-request', { columnId: columnNode.id });
				const failure = await waitForEvent(unauthorizedIoClient, 'create-card-failure');

				expect(failure).toEqual({ columnId: columnNode.id });
			});
		});
	});

	describe('copy column', () => {
		describe('when column exists', () => {
			it('should answer with copied column', async () => {
				const { columnNode } = await setup();
				const columnId = columnNode.id;

				ioClient.emit('duplicate-column-request', { columnId });
				const success = (await waitForEvent(ioClient, 'duplicate-column-success')) as {
					columnId: string;
					copiedColumn: ColumnProps;
				};

				expect(Object.keys(success)).toEqual(
					expect.arrayContaining(['columnId', 'duplicatedColumn', 'failedFileNames'])
				);
			});
		});

		describe('when user is not authorized', () => {
			it('should answer with failure', async () => {
				const { columnNode } = await setup();
				const columnId = columnNode.id;

				unauthorizedIoClient.emit('duplicate-column-request', { columnId });
				const failure = await waitForEvent(unauthorizedIoClient, 'duplicate-column-failure');

				expect(failure).toEqual({ columnId });
			});
		});
	});

	describe('copy card', () => {
		describe('when card exists', () => {
			it('should answer with copied card', async () => {
				const { cardNodes } = await setup();
				const cardId = cardNodes[0].id;

				ioClient.emit('duplicate-card-request', { cardId });
				const success = (await waitForEvent(ioClient, 'duplicate-card-success')) as {
					cardId: string;
					copiedCard: CardProps;
				};

				expect(Object.keys(success)).toEqual(expect.arrayContaining(['cardId', 'duplicatedCard', 'failedFileNames']));
			});
		});

		describe('when user is not authorized', () => {
			it('should answer with failure', async () => {
				const { cardNodes } = await setup();
				const cardId = cardNodes[0].id;

				unauthorizedIoClient.emit('duplicate-card-request', { cardId });
				const failure = await waitForEvent(unauthorizedIoClient, 'duplicate-card-failure');

				expect(failure).toEqual({ cardId });
			});
		});
	});

	describe('fetch board', () => {
		describe('when board exists', () => {
			it('should answer with success', async () => {
				const { columnBoardNode } = await setup();
				const boardId = columnBoardNode.id;

				ioClient.emit('fetch-board-request', { boardId });
				const success = await waitForEvent(ioClient, 'fetch-board-success');

				expect(success).toEqual(expect.objectContaining({ id: boardId }));
			});
		});

		describe('when user is not authorized', () => {
			it('should answer with failure', async () => {
				const { columnBoardNode } = await setup();
				const boardId = columnBoardNode.id;

				unauthorizedIoClient.emit('fetch-board-request', { boardId });
				const failure = await waitForEvent(unauthorizedIoClient, 'fetch-board-failure');

				expect(failure).toEqual({ boardId });
			});
		});
	});

	describe('move card', () => {
		describe('when moving card to another column', () => {
			it('should answer with success', async () => {
				const { columnNode, columnNode2, cardNodes } = await setup();

				const moveCardProps = {
					cardId: cardNodes[0].id,
					oldIndex: 0,
					newIndex: 0,
					fromColumnId: columnNode.id,
					fromColumnIndex: 0,
					toColumnIndex: 1,
					toColumnId: columnNode2.id,
				};

				ioClient.emit('move-card-request', moveCardProps);
				const success = await waitForEvent(ioClient, 'move-card-success');

				expect(success).toEqual(expect.objectContaining({ toColumnId: columnNode2.id }));
			});
		});

		describe('when moving card to another index in the same column', () => {
			it('should answer with success', async () => {
				const { columnNode, cardNodes } = await setup();

				const moveCardProps = {
					cardId: cardNodes[0].id,
					oldIndex: 0,
					newIndex: 1,
					fromColumnId: columnNode.id,
					fromColumnIndex: 0,
					toColumnIndex: 0,
					toColumnId: columnNode.id,
				};

				ioClient.emit('move-card-request', moveCardProps);
				const success = await waitForEvent(ioClient, 'move-card-success');

				expect(success).toEqual(expect.objectContaining(moveCardProps));
			});
		});

		describe('when user is not authorized', () => {
			it('should answer with failure', async () => {
				const { columnNode, cardNodes } = await setup();

				const moveCardProps = {
					cardId: cardNodes[0].id,
					oldIndex: 0,
					newIndex: 1,
					fromColumnId: columnNode.id,
					fromColumnIndex: 0,
					toColumnIndex: 0,
					toColumnId: columnNode.id,
				};

				unauthorizedIoClient.emit('move-card-request', moveCardProps);
				const failure = await waitForEvent(unauthorizedIoClient, 'move-card-failure');

				expect(failure).toEqual(moveCardProps);
			});
		});
	});

	describe('move card to board', () => {
		describe('when moving card to another column', () => {
			it('should answer with success', async () => {
				const { columnNode, columnNode2, cardNodes } = await setup();

				const moveCardToBoardProps = {
					cardId: cardNodes[0].id,
					fromColumnId: columnNode.id,
					toColumnId: columnNode2.id,
				};

				ioClient.emit('move-card-to-board-request', moveCardToBoardProps);
				const success = await waitForEvent(ioClient, 'move-card-to-board-success');

				expect(success).toEqual(
					expect.objectContaining({
						toColumn: { id: columnNode2.id, title: columnNode2.title },
					})
				);
			});
		});

		describe('when moving card to another board', () => {
			const setupWithSecondBoard = async () => {
				const params = await setup();
				const { columnBoardNode } = params;

				const secondColumnBoardNode = columnBoardEntityFactory.buildWithId({
					context: columnBoardNode.context,
				});
				const secondColumnNode = columnEntityFactory.withParent(secondColumnBoardNode).build();
				await em.persist([secondColumnBoardNode, secondColumnNode]).flush();
				em.clear();

				return { secondColumnNode, ...params };
			};

			it('should answer with success', async () => {
				const { columnNode, secondColumnNode, cardNodes } = await setupWithSecondBoard();

				const moveCardToBoardProps = {
					cardId: cardNodes[0].id,
					fromColumnId: columnNode.id,
					toColumnId: secondColumnNode.id,
				};

				ioClient.emit('move-card-to-board-request', moveCardToBoardProps);
				const success = await waitForEvent(ioClient, 'move-card-to-board-success');

				expect(success).toEqual(
					expect.objectContaining({ toColumn: { id: secondColumnNode.id, title: secondColumnNode.title } })
				);
			});
		});

		describe('when user is not authorized', () => {
			it('should answer with failure', async () => {
				const { columnNode, cardNodes } = await setup();

				const moveCardToBoardProps = {
					cardId: cardNodes[0].id,
					fromColumnId: columnNode.id,
					toColumnId: columnNode.id,
				};

				unauthorizedIoClient.emit('move-card-to-board-request', moveCardToBoardProps);
				const failure = await waitForEvent(unauthorizedIoClient, 'move-card-to-board-failure');

				expect(failure).toEqual(moveCardToBoardProps);
			});
		});
	});

	describe('update column title', () => {
		describe('when column exists', () => {
			it('should answer with success', async () => {
				const { columnNode } = await setup();

				ioClient.emit('update-column-title-request', { columnId: columnNode.id, newTitle: 'new title' });
				const success = await waitForEvent(ioClient, 'update-column-title-success');

				expect(success).toEqual(expect.objectContaining({ columnId: columnNode.id }));
			});
		});

		describe('when user is not authorized', () => {
			it('should answer with failure', async () => {
				const { columnNode } = await setup();
				const updateColumnProps = { columnId: columnNode.id, newTitle: 'new title' };

				unauthorizedIoClient.emit('update-column-title-request', updateColumnProps);
				const failure = await waitForEvent(unauthorizedIoClient, 'update-column-title-failure');

				expect(failure).toEqual(updateColumnProps);
			});
		});
	});

	describe('delete board', () => {
		describe('when board exists', () => {
			it('should answer with success', async () => {
				const { columnBoardNode } = await setup();
				const boardId = columnBoardNode.id;

				ioClient.emit('delete-board-request', { boardId });
				const success = await waitForEvent(ioClient, 'delete-board-success');

				expect(success).toEqual(expect.objectContaining({ boardId }));
			});
		});

		describe('when user is not authorized', () => {
			it('should answer with failure', async () => {
				const { columnBoardNode } = await setup();
				const boardId = columnBoardNode.id;

				unauthorizedIoClient.emit('delete-board-request', { boardId });
				const failure = await waitForEvent(unauthorizedIoClient, 'delete-board-failure');

				expect(failure).toEqual({ boardId });
			});
		});
	});

	describe('update board title', () => {
		describe('when board exists', () => {
			it('should answer with success', async () => {
				const { columnBoardNode } = await setup();
				const boardId = columnBoardNode.id;

				ioClient.emit('update-board-title-request', { boardId, newTitle: 'new title' });
				const success = await waitForEvent(ioClient, 'update-board-title-success');

				expect(success).toEqual(expect.objectContaining({ boardId }));
			});
		});

		describe('when user is not authorized', () => {
			it('should answer with failure', async () => {
				const { columnBoardNode } = await setup();
				const boardId = columnBoardNode.id;

				unauthorizedIoClient.emit('update-board-title-request', { boardId, newTitle: 'new title' });
				const failure = await waitForEvent(unauthorizedIoClient, 'update-board-title-failure');

				expect(failure).toBeDefined();
				expect(failure).toEqual({ boardId, newTitle: 'new title' });
			});
		});
	});

	describe('create column', () => {
		describe('when board exists', () => {
			it('should answer with new column', async () => {
				const { columnBoardNode } = await setup();
				const boardId = columnBoardNode.id;

				ioClient.emit('create-column-request', { boardId });
				const success = (await waitForEvent(ioClient, 'create-column-success')) as Record<string, unknown>;

				expect(Object.keys(success)).toEqual(expect.arrayContaining(['boardId', 'newColumn']));
			});
		});

		describe('when user is not authorized', () => {
			it('should answer with failure', async () => {
				const { columnBoardNode } = await setup();
				const boardId = columnBoardNode.id;

				unauthorizedIoClient.emit('create-column-request', { boardId });
				const failure = await waitForEvent(unauthorizedIoClient, 'create-column-failure');

				expect(failure).toEqual({ boardId });
			});
		});
	});

	describe('update readers can edit', () => {
		describe('when board exists', () => {
			it('should answer with success', async () => {
				const { columnBoardNode } = await setup();
				const boardId = columnBoardNode.id;

				ioClient.emit('update-readers-can-edit-request', { boardId, readersCanEdit: false });
				const success = await waitForEvent(ioClient, 'update-readers-can-edit-success');

				expect(success).toEqual(expect.objectContaining({ boardId, readersCanEdit: false }));
			});
		});

		describe('when user is not authorized', () => {
			it('should answer with failure', async () => {
				const { columnBoardNode } = await setup();
				const boardId = columnBoardNode.id;

				unauthorizedIoClient.emit('update-readers-can-edit-request', { boardId, readersCanEdit: false });
				const failure = await waitForEvent(unauthorizedIoClient, 'update-readers-can-edit-failure');

				expect(failure).toEqual({ boardId, readersCanEdit: false });
			});
		});
	});

	describe('update board visibility', () => {
		describe('when board exists', () => {
			it('should answer with success', async () => {
				const { columnBoardNode } = await setup();
				const boardId = columnBoardNode.id;

				ioClient.emit('update-board-visibility-request', { boardId, isVisible: false });
				const success = await waitForEvent(ioClient, 'update-board-visibility-success');

				expect(success).toEqual(expect.objectContaining({ boardId, isVisible: false }));
			});
		});

		describe('when user is not authorized', () => {
			it('should answer with failure', async () => {
				const { columnBoardNode } = await setup();
				const boardId = columnBoardNode.id;

				unauthorizedIoClient.emit('update-board-visibility-request', { boardId, isVisible: false });
				const failure = await waitForEvent(unauthorizedIoClient, 'update-board-visibility-failure');

				expect(failure).toEqual({ boardId, isVisible: false });
			});
		});
	});

	describe('update board layout', () => {
		describe('when board exists', () => {
			it('should answer with success', async () => {
				const { columnBoardNode } = await setup();
				const boardId = columnBoardNode.id;

				ioClient.emit('update-board-layout-request', { boardId, layout: BoardLayout.LIST });
				const success = await waitForEvent(ioClient, 'update-board-layout-success');

				expect(success).toEqual(expect.objectContaining({ boardId, layout: BoardLayout.LIST }));
			});
		});

		describe('when user is not authorized', () => {
			it('should answer with failure', async () => {
				const { columnBoardNode } = await setup();
				const boardId = columnBoardNode.id;

				unauthorizedIoClient.emit('update-board-layout-request', { boardId, layout: BoardLayout.LIST });
				const failure = await waitForEvent(unauthorizedIoClient, 'update-board-layout-failure');

				expect(failure).toEqual({ boardId, layout: BoardLayout.LIST });
			});
		});
	});

	describe('delete column', () => {
		describe('when column exists', () => {
			it('should answer with success', async () => {
				const { columnNode } = await setup();
				const columnId = columnNode.id;

				ioClient.emit('delete-column-request', { columnId });
				const success = await waitForEvent(ioClient, 'delete-column-success');

				expect(success).toEqual(expect.objectContaining({ columnId }));
			});
		});

		describe('when user is not authorized', () => {
			it('should answer with failure', async () => {
				const { columnNode } = await setup();
				const columnId = columnNode.id;

				unauthorizedIoClient.emit('delete-column-request', { columnId });
				const failure = await waitForEvent(unauthorizedIoClient, 'delete-column-failure');

				expect(failure).toEqual({ columnId });
			});
		});
	});

	describe('move column', () => {
		describe('when column does exist', () => {
			it('should answer with success', async () => {
				const { columnBoardNode, columnNode } = await setup();

				const payload = {
					targetBoardId: columnBoardNode.id,
					columnMove: {
						addedIndex: 1,
						removedIndex: 0,
						columnId: columnNode.id,
					},
				};

				ioClient.emit('move-column-request', payload);
				const success = await waitForEvent(ioClient, 'move-column-success');

				expect(success).toEqual(expect.objectContaining(payload));
			});
		});

		describe('when user is not authorized', () => {
			it('should answer with failure', async () => {
				const { columnBoardNode, columnNode } = await setup();

				const payload = {
					targetBoardId: columnBoardNode.id,
					columnMove: {
						addedIndex: 1,
						removedIndex: 0,
						columnId: columnNode.id,
					},
				};

				unauthorizedIoClient.emit('move-column-request', payload);
				const failure = await waitForEvent(unauthorizedIoClient, 'move-column-failure');

				expect(failure).toEqual(payload);
			});
		});
	});

	describe('update card title', () => {
		describe('when card exists', () => {
			it('should answer with success', async () => {
				const { cardNodes } = await setup();
				const cardId = cardNodes[0].id;

				ioClient.emit('update-card-title-request', { cardId, newTitle: 'new title' });
				const success = await waitForEvent(ioClient, 'update-card-title-success');

				expect(success).toEqual(expect.objectContaining({ cardId }));
			});
		});

		describe('when user is not authorized', () => {
			it('should answer with failure', async () => {
				const { cardNodes } = await setup();
				const payload = { cardId: cardNodes[0].id, newTitle: 'new title' };

				unauthorizedIoClient.emit('update-card-title-request', payload);
				const failure = await waitForEvent(unauthorizedIoClient, 'update-card-title-failure');

				expect(failure).toEqual(payload);
			});
		});
	});

	describe('update card height', () => {
		describe('when card exists', () => {
			it('should answer with success', async () => {
				const { cardNodes } = await setup();
				const cardId = cardNodes[0].id;
				const newHeight = 200;

				ioClient.emit('update-card-height-request', { cardId, newHeight });
				const success = await waitForEvent(ioClient, 'update-card-height-success');

				expect(success).toEqual(expect.objectContaining({ cardId, newHeight }));
			});
		});

		describe('when user is not authorized', () => {
			it('should answer with failure', async () => {
				const { cardNodes } = await setup();
				const cardId = cardNodes[0].id;
				const newHeight = 200;

				unauthorizedIoClient.emit('update-card-height-request', { cardId, newHeight });
				const failure = await waitForEvent(unauthorizedIoClient, 'update-card-height-failure');

				expect(failure).toEqual({ cardId, newHeight });
			});
		});
	});

	describe('update card color', () => {
		describe('when card exists', () => {
			it('should answer with success', async () => {
				const { cardNodes } = await setup();
				const cardId = cardNodes[0].id;
				const backgroundColor = Colors.RED;

				ioClient.emit('update-card-color-request', { cardId, backgroundColor });
				const success = await waitForEvent(ioClient, 'update-card-color-success');

				expect(success).toEqual(expect.objectContaining({ cardId, backgroundColor }));
			});
		});

		describe('when user is not authorized', () => {
			it('should answer with failure', async () => {
				const { cardNodes } = await setup();
				const cardId = cardNodes[0].id;
				const backgroundColor = Colors.RED;

				unauthorizedIoClient.emit('update-card-color-request', { cardId, backgroundColor });
				const failure = await waitForEvent(unauthorizedIoClient, 'update-card-color-failure');

				expect(failure).toEqual({ cardId, backgroundColor });
			});
		});
	});

	describe('fetch card', () => {
		describe('when card exists', () => {
			it('should answer with success', async () => {
				const { cardNodes } = await setup();
				const cardIds = cardNodes.map((card) => card.id);

				ioClient.emit('fetch-card-request', { cardIds });
				const success = (await waitForEvent(ioClient, 'fetch-card-success')) as { cards: { title: string }[] };

				expect(success.cards[1]?.title).toEqual(cardNodes[1].title);
			});
		});

		describe('when user is not authorized', () => {
			it('should not return any cards', async () => {
				const { cardNodes } = await setup();
				const cardIds = cardNodes.map((card) => card.id);

				unauthorizedIoClient.emit('fetch-card-request', { cardIds });

				const success = (await waitForEvent(unauthorizedIoClient, 'fetch-card-success')) as {
					cards: { title: string }[];
				};

				expect(success.cards.length).toEqual(0);
			});
		});

		describe('when an error is thrown', () => {
			it('should answer with failure', async () => {
				const { cardNodes, columnNode } = await setup();

				const uc = app.get(CardUc);
				// currently, an error here is unlikely as the code simply returns an empty array in most cases.
				// still, we need to test that errorhandling in the gateway works as expected
				jest.spyOn(uc, 'findCards').mockImplementationOnce(() => {
					throw new Error('error');
				});

				ioClient.emit('fetch-card-request', { cardIds: [cardNodes[0].id, columnNode.id] });
				const failure = await waitForEvent(ioClient, 'fetch-card-failure');

				expect(failure).toBeDefined();
			});
		});
	});

	describe('delete card', () => {
		describe('when card exists', () => {
			it('should answer with success', async () => {
				const { cardNodes } = await setup();
				const cardId = cardNodes[0].id;

				ioClient.emit('delete-card-request', { cardId });
				const success = await waitForEvent(ioClient, 'delete-card-success');

				expect(success).toEqual(expect.objectContaining({ cardId }));
			});
		});

		describe('when user is not authorized', () => {
			it('should answer with failure', async () => {
				const { cardNodes } = await setup();
				const cardId = cardNodes[0].id;

				unauthorizedIoClient.emit('delete-card-request', { cardId });
				const failure = await waitForEvent(unauthorizedIoClient, 'delete-card-failure');

				expect(failure).toEqual({ cardId });
			});
		});
	});

	describe('create element', () => {
		it('should answer with success', async () => {
			const { cardNodes } = await setup();
			const cardId = cardNodes[1].id;

			ioClient.emit('create-element-request', { cardId, type: ContentElementType.RICH_TEXT });
			const success = (await waitForEvent(ioClient, 'create-element-success')) as {
				cardId: string;
				newElement: unknown;
			};

			expect(Object.keys(success)).toEqual(expect.arrayContaining(['cardId', 'newElement']));
		});

		describe('when user is not authorized', () => {
			it('should answer with failure', async () => {
				const { cardNodes } = await setup();
				const cardId = cardNodes[1].id;

				unauthorizedIoClient.emit('create-element-request', { cardId, type: ContentElementType.RICH_TEXT });
				const failure = await waitForEvent(unauthorizedIoClient, 'create-element-failure');

				expect(failure).toEqual({ cardId, type: ContentElementType.RICH_TEXT });
			});
		});
	});

	describe('delete element', () => {
		describe('when element exists', () => {
			it('should answer with success', async () => {
				const { cardNodes, elementNodes } = await setup();
				const cardId = cardNodes[0].id;
				const elementId = elementNodes[0].id;

				ioClient.emit('delete-element-request', { cardId, elementId });
				const success = await waitForEvent(ioClient, 'delete-element-success');

				expect(success).toEqual(expect.objectContaining({ cardId, elementId }));
			});
		});

		describe('when user is not authorized', () => {
			it('should answer with failure', async () => {
				const { cardNodes, elementNodes } = await setup();
				const cardId = cardNodes[0].id;
				const elementId = elementNodes[0].id;

				unauthorizedIoClient.emit('delete-element-request', { cardId, elementId });
				const failure = await waitForEvent(unauthorizedIoClient, 'delete-element-failure');

				expect(failure).toEqual({ cardId, elementId });
			});
		});
	});

	describe('update element', () => {
		describe('when element exists', () => {
			it('should answer with success', async () => {
				const { elementNodes } = await setup();
				const elementId = elementNodes[0].id;

				const payload = {
					elementId,
					data: {
						type: ContentElementType.RICH_TEXT,
						content: { text: 'some new text', inputFormat: InputFormat.PLAIN_TEXT },
					},
				};

				ioClient.emit('update-element-request', payload);
				const success = await waitForEvent(ioClient, 'update-element-success');

				expect(success).toEqual(expect.objectContaining(payload));
			});
		});

		describe('when user is not authorized', () => {
			it('should answer with failure', async () => {
				const { elementNodes } = await setup();
				const elementId = elementNodes[0].id;

				const payload = {
					elementId,
					data: {
						type: ContentElementType.RICH_TEXT,
						content: { text: 'some new text', inputFormat: InputFormat.PLAIN_TEXT },
					},
				};

				unauthorizedIoClient.emit('update-element-request', payload);
				const failure = await waitForEvent(unauthorizedIoClient, 'update-element-failure');

				expect(failure).toEqual(payload);
			});
		});

		describe('when the content is for a collaborative text editor', () => {
			it('should answer with failure and not update the element', async () => {
				const { elementNodes } = await setup();
				const updateElementSpy = jest.spyOn(app.get(ElementUc), 'updateElement');

				const payload = {
					elementId: elementNodes[0].id,
					data: {
						type: ContentElementType.COLLABORATIVE_TEXT_EDITOR,
						content: { html: '<strong>text</strong>' },
					},
				};

				ioClient.emit('update-element-request', payload);
				const failure = await waitForEvent(ioClient, 'update-element-failure');

				expect(failure).toEqual(payload);
				expect(updateElementSpy).not.toHaveBeenCalled();
				updateElementSpy.mockRestore();
			});
		});
	});

	describe('move element', () => {
		describe('when element exists', () => {
			it('should answer with success', async () => {
				const { cardNodes, elementNodes } = await setup();
				const payload = { elementId: elementNodes[0].id, toCardId: cardNodes[0].id, toPosition: 2 };

				ioClient.emit('move-element-request', payload);
				const success = await waitForEvent(ioClient, 'move-element-success');

				expect(success).toEqual(expect.objectContaining(payload));
			});
		});

		describe('when user is not authorized', () => {
			it('should answer with failure', async () => {
				const { cardNodes, elementNodes } = await setup();
				const payload = { elementId: elementNodes[0].id, toCardId: cardNodes[0].id, toPosition: 2 };

				unauthorizedIoClient.emit('move-element-request', payload);
				const failure = await waitForEvent(unauthorizedIoClient, 'move-element-failure');

				expect(failure).toEqual(payload);
			});
		});
	});
});
