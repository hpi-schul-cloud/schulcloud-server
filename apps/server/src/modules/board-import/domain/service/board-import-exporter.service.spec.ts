import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { ObjectId } from '@mikro-orm/mongodb';
import {
	BoardFeature,
	type BoardResponse,
	BoardsClientAdapter,
	CardClientAdapter,
	type CardControllerCreateElement201Response,
	type CardResponse,
	Colors,
	ColumnClientAdapter,
	type ColumnResponse,
	ContentElementType,
} from '@infra/common-cartridge-clients';
import { Logger } from '@infra/logger';
import { HttpStatus } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { InputFormat } from '@shared/domain/types';
import { axiosErrorFactory } from '@testing/factory/axios-error.factory';
import { axiosResponseFactory } from '@testing/factory/axios-response.factory';
import { boardImportJobFactory, boardPlanFactory } from '../../testing';
import { BOARD_IMPORT_JOB_REPO, type BoardImportJobRepo } from '../interface';
import {
	BoardImportFileTransferFailure,
	type BoardImportNote,
	BoardImportNoteType,
	BoardImportTargetType,
	H5P_ELEMENT_KIND,
	IntermediateElementType,
	PlannedBoardLayout,
	PlannedCardColor,
	type PlannedElement,
	PlannedElementType,
	type PlannedFileElement,
} from '../type';
import { BoardImportExporterService } from './board-import-exporter.service';
import { BoardImportFileTransferService } from './board-import-file-transfer.service';
import { BoardImportH5pImportService } from './board-import-h5p-import.service';
import { BoardImportLinkPreviewService } from './board-import-link-preview.service';
import { type BoardImportUserSession } from './board-import-user-session';

describe(BoardImportExporterService.name, () => {
	let module: TestingModule;
	let service: BoardImportExporterService;
	let repo: DeepMocked<BoardImportJobRepo>;
	let boardsClient: DeepMocked<BoardsClientAdapter>;
	let columnClient: DeepMocked<ColumnClientAdapter>;
	let cardClient: DeepMocked<CardClientAdapter>;
	let linkPreviewService: DeepMocked<BoardImportLinkPreviewService>;
	let fileTransferService: DeepMocked<BoardImportFileTransferService>;
	let h5pImportService: DeepMocked<BoardImportH5pImportService>;
	let logger: DeepMocked<Logger>;

	beforeAll(async () => {
		module = await Test.createTestingModule({
			providers: [
				BoardImportExporterService,
				{ provide: BOARD_IMPORT_JOB_REPO, useValue: createMock<BoardImportJobRepo>() },
				{ provide: BoardsClientAdapter, useValue: createMock<BoardsClientAdapter>() },
				{ provide: ColumnClientAdapter, useValue: createMock<ColumnClientAdapter>() },
				{ provide: CardClientAdapter, useValue: createMock<CardClientAdapter>() },
				{ provide: BoardImportLinkPreviewService, useValue: createMock<BoardImportLinkPreviewService>() },
				{ provide: BoardImportFileTransferService, useValue: createMock<BoardImportFileTransferService>() },
				{ provide: BoardImportH5pImportService, useValue: createMock<BoardImportH5pImportService>() },
				{ provide: Logger, useValue: createMock<Logger>() },
			],
		}).compile();

		service = module.get(BoardImportExporterService);
		repo = module.get(BOARD_IMPORT_JOB_REPO);
		boardsClient = module.get(BoardsClientAdapter);
		columnClient = module.get(ColumnClientAdapter);
		cardClient = module.get(CardClientAdapter);
		linkPreviewService = module.get(BoardImportLinkPreviewService);
		fileTransferService = module.get(BoardImportFileTransferService);
		h5pImportService = module.get(BoardImportH5pImportService);
		logger = module.get(Logger);
	});

	afterAll(async () => {
		await module.close();
	});

	afterEach(() => {
		jest.resetAllMocks();
	});

	const setupSession = () => {
		const token = 'token';
		const session = createMock<BoardImportUserSession>();
		session.call.mockImplementation((request) => request(token));

		return { token, session };
	};

	const newId = (): string => new ObjectId().toHexString();

	const buildColumn = (): ColumnResponse => {
		const column = createMock<ColumnResponse>({ id: newId() });

		return column;
	};

	const buildCard = (title: string | undefined, elementIds: string[]): CardResponse => {
		const elements = elementIds.map((elementId) =>
			createMock<CardResponse['elements'][number]>({ id: elementId, type: ContentElementType.RICH_TEXT })
		);
		const card = createMock<CardResponse>({ id: newId(), title, elements });

		return card;
	};

	const textParams = (html: string) => {
		return {
			data: { type: ContentElementType.RICH_TEXT, content: { text: html, inputFormat: InputFormat.RICH_TEXT_CK5 } },
		};
	};

	const fileParams = (caption: string, alternativeText: string) => {
		return { data: { type: ContentElementType.FILE, content: { caption, alternativeText } } };
	};

	const captionParams = (file: Pick<PlannedFileElement, 'name'>) => fileParams(file.name, '');

	const text1 = '<p>Text 1</p>';
	const text2 = '<p>Text 2</p>';
	const text3 = '<p>Text 3</p>';
	const plan = boardPlanFactory.build({
		columns: [
			{
				title: 'First',
				cards: [
					{
						title: 'Card 1',
						color: PlannedCardColor.CYAN,
						elements: [
							{ type: PlannedElementType.TEXT, html: text1 },
							{ type: PlannedElementType.TEXT, html: text2 },
						],
					},
					{ title: 'Card 2', elements: [] },
				],
			},
			{
				title: 'Second',
				cards: [{ title: 'Card 3', elements: [{ type: PlannedElementType.TEXT, html: text3 }] }],
			},
		],
	});

	const [firstPlannedColumn, secondPlannedColumn] = plan.columns;
	const [plannedCard1, plannedCard2] = firstPlannedColumn.cards;
	const [plannedCard3] = secondPlannedColumn.cards;

	describe('export', () => {
		describe('when the job has no board', () => {
			const setup = () => {
				const { token, session } = setupSession();
				const boardId = newId();
				const target = { type: BoardImportTargetType.COURSE, id: newId() };
				const job = boardImportJobFactory.build({ target });
				const boardParams = { title: plan.title, parentId: target.id, parentType: target.type, layout: 'columns' };
				const firstColumn = buildColumn();
				const secondColumn = buildColumn();
				const card1 = buildCard(undefined, [newId(), newId()]);
				const card2 = buildCard(undefined, []);
				const card3 = buildCard(undefined, [newId()]);

				boardsClient.createBoard.mockResolvedValueOnce({ id: boardId });
				boardsClient.createBoardColumn.mockResolvedValueOnce(firstColumn).mockResolvedValueOnce(secondColumn);
				columnClient.createCard.mockResolvedValueOnce(card1).mockResolvedValueOnce(card2).mockResolvedValueOnce(card3);

				return { token, session, job, boardId, boardParams, firstColumn, secondColumn, card1, card2, card3 };
			};

			it('should create the board with the title of the plan in the target of the job', async () => {
				const { token, session, job, boardParams } = setup();

				await service.export(job, session, plan);

				expect(boardsClient.createBoard).toHaveBeenCalledWith(token, boardParams);
			});

			it('should store the board in the job', async () => {
				const { session, job, boardId } = setup();

				await service.export(job, session, plan);

				expect(repo.setBoardId).toHaveBeenCalledWith(job.id, job.attempts, boardId);
			});

			it('should create one column for each column of the plan and set its title', async () => {
				const { token, session, job, boardId, firstColumn, secondColumn } = setup();

				await service.export(job, session, plan);

				expect(boardsClient.createBoardColumn).toHaveBeenCalledTimes(2);
				expect(boardsClient.createBoardColumn).toHaveBeenCalledWith(token, boardId);
				expect(columnClient.updateBoardColumnTitle.mock.calls).toEqual([
					[token, firstColumn.id, { title: firstPlannedColumn.title }],
					[token, secondColumn.id, { title: secondPlannedColumn.title }],
				]);
			});

			it('should create the cards in the order of the plan, each with its empty elements', async () => {
				const { token, session, job, firstColumn, secondColumn } = setup();

				await service.export(job, session, plan);

				expect(columnClient.createCard.mock.calls).toEqual([
					[
						token,
						firstColumn.id,
						{ requiredEmptyElements: [ContentElementType.RICH_TEXT, ContentElementType.RICH_TEXT] },
					],
					[token, firstColumn.id, { requiredEmptyElements: [] }],
					[token, secondColumn.id, { requiredEmptyElements: [ContentElementType.RICH_TEXT] }],
				]);
			});

			it('should set the titles of the cards', async () => {
				const { token, session, job, card1, card2, card3 } = setup();

				await service.export(job, session, plan);

				expect(cardClient.updateCardTitle.mock.calls).toEqual([
					[token, card1.id, { title: plannedCard1.title }],
					[token, card2.id, { title: plannedCard2.title }],
					[token, card3.id, { title: plannedCard3.title }],
				]);
			});

			it('should set the colour of each card that has a colour', async () => {
				const { token, session, job, card1 } = setup();

				await service.export(job, session, plan);

				expect(cardClient.updateCardColor.mock.calls).toEqual([[token, card1.id, { backgroundColor: Colors.CYAN }]]);
			});

			it('should store the checkpoint of a card after its colour is set', async () => {
				const { session, job } = setup();

				await service.export(job, session, plan);

				expect(cardClient.updateCardColor.mock.invocationCallOrder[0]).toBeLessThan(
					repo.closeOpenCard.mock.invocationCallOrder[0]
				);
			});

			it('should write the texts into the elements of the cards', async () => {
				const { token, session, job, card1, card3 } = setup();

				await service.export(job, session, plan);

				expect(cardClient.updateCardElement.mock.calls).toEqual([
					[token, card1.elements[0].id, textParams(text1)],
					[token, card1.elements[1].id, textParams(text2)],
					[token, card3.elements[0].id, textParams(text3)],
				]);
				expect(cardClient.createCardElement).not.toHaveBeenCalled();
			});

			it('should not read the board', async () => {
				const { session, job } = setup();

				await service.export(job, session, plan);

				expect(boardsClient.getBoardSkeletonById).not.toHaveBeenCalled();
			});

			it('should store a checkpoint for each column and card, in the order of the plan', async () => {
				const { session, job, firstColumn, secondColumn, card1, card2, card3 } = setup();

				await service.export(job, session, plan);

				expect(repo.addColumnCheckpoint.mock.calls).toEqual([
					[job.id, job.attempts, firstColumn.id],
					[job.id, job.attempts, secondColumn.id],
				]);
				expect(repo.closeOpenCard.mock.calls).toEqual([
					[job.id, job.attempts, 0, card1.id],
					[job.id, job.attempts, 0, card2.id],
					[job.id, job.attempts, 1, card3.id],
				]);
			});

			it('should store each card with its elements as the open card before its content is written', async () => {
				const { session, job, card1, card2, card3 } = setup();

				await service.export(job, session, plan);

				expect(repo.setOpenCard.mock.calls).toEqual([
					[
						job.id,
						job.attempts,
						0,
						{ cardId: card1.id, elementIds: card1.elements.map((element) => element.id), writtenElements: 0 },
						[],
					],
					[job.id, job.attempts, 0, { cardId: card2.id, elementIds: [], writtenElements: 0 }, []],
					[job.id, job.attempts, 1, { cardId: card3.id, elementIds: [card3.elements[0].id], writtenElements: 0 }, []],
				]);
				expect(repo.setOpenCard.mock.invocationCallOrder[0]).toBeLessThan(
					cardClient.updateCardTitle.mock.invocationCallOrder[0]
				);
			});

			it('should not store the number of written elements for a text', async () => {
				const { session, job } = setup();

				await service.export(job, session, plan);

				expect(repo.setWrittenElements).not.toHaveBeenCalled();
			});

			it('should store the checkpoint of a card after the texts of the card are written', async () => {
				const { session, job } = setup();

				await service.export(job, session, plan);

				expect(cardClient.updateCardElement.mock.invocationCallOrder[1]).toBeLessThan(
					repo.closeOpenCard.mock.invocationCallOrder[0]
				);
			});
		});

		describe('when a column and a card of the plan have no title', () => {
			const setup = () => {
				const { session } = setupSession();
				const job = boardImportJobFactory.build();
				const planWithoutTitles = boardPlanFactory.build({
					columns: [
						{ title: '', cards: [{ title: '', elements: [{ type: PlannedElementType.TEXT, html: '<p>Text</p>' }] }] },
					],
				});

				boardsClient.createBoard.mockResolvedValueOnce({ id: newId() });
				boardsClient.createBoardColumn.mockResolvedValueOnce(buildColumn());
				columnClient.createCard.mockResolvedValueOnce(buildCard(undefined, [newId()]));

				return { session, job, planWithoutTitles };
			};

			it('should set no title', async () => {
				const { session, job, planWithoutTitles } = setup();

				await service.export(job, session, planWithoutTitles);

				expect(columnClient.updateBoardColumnTitle).not.toHaveBeenCalled();
				expect(cardClient.updateCardTitle).not.toHaveBeenCalled();
			});
		});

		describe('when the plan has the layout of a single-column board', () => {
			const setup = () => {
				const { token, session } = setupSession();
				const job = boardImportJobFactory.build();
				const listPlan = boardPlanFactory.build({
					layout: PlannedBoardLayout.LIST,
					columns: [
						{ title: 'First', cards: [] },
						{ title: 'Second', cards: [] },
					],
				});

				boardsClient.createBoard.mockResolvedValueOnce({ id: newId() });
				boardsClient.createBoardColumn.mockResolvedValueOnce(buildColumn()).mockResolvedValueOnce(buildColumn());

				return { token, session, job, listPlan };
			};

			it('should create a single-column board', async () => {
				const { token, session, job, listPlan } = setup();

				await service.export(job, session, listPlan);

				expect(boardsClient.createBoard).toHaveBeenCalledWith(token, expect.objectContaining({ layout: 'list' }));
			});
		});

		describe('when a stored plan has one column and no layout', () => {
			const setup = () => {
				const { token, session } = setupSession();
				const job = boardImportJobFactory.build();
				const planWithoutLayout = boardPlanFactory.build({ columns: [{ title: 'Section', cards: [] }] });

				boardsClient.createBoard.mockResolvedValueOnce({ id: newId() });
				boardsClient.createBoardColumn.mockResolvedValueOnce(buildColumn());

				return { token, session, job, planWithoutLayout };
			};

			it('should create a multi-column board', async () => {
				const { token, session, job, planWithoutLayout } = setup();

				await service.export(job, session, planWithoutLayout);

				expect(boardsClient.createBoard).toHaveBeenCalledWith(token, expect.objectContaining({ layout: 'columns' }));
			});
		});

		describe('when the colour of a card cannot be set', () => {
			const setup = (error: unknown) => {
				const { session } = setupSession();
				const job = boardImportJobFactory.build();
				const card = buildCard(undefined, []);
				const planWithColor = boardPlanFactory.build({
					columns: [{ title: 'Column', cards: [{ title: 'Card', color: PlannedCardColor.PINK, elements: [] }] }],
				});

				boardsClient.createBoard.mockResolvedValueOnce({ id: newId() });
				boardsClient.createBoardColumn.mockResolvedValueOnce(buildColumn());
				columnClient.createCard.mockResolvedValueOnce(card);
				cardClient.updateCardColor.mockRejectedValueOnce(error);

				return { session, job, card, planWithColor };
			};

			describe('when the API rejects the request', () => {
				const setupRejected = () => {
					const error = axiosErrorFactory.build({
						response: axiosResponseFactory.build({ status: HttpStatus.BAD_REQUEST }),
					});

					return { ...setup(error), error };
				};

				it('should store the checkpoint of the card without its colour', async () => {
					const { session, job, card, planWithColor } = setupRejected();

					await service.export(job, session, planWithColor);

					expect(repo.closeOpenCard).toHaveBeenCalledWith(job.id, job.attempts, 0, card.id);
				});

				it('should log a warning with the status', async () => {
					const { session, job, planWithColor, error } = setupRejected();

					await service.export(job, session, planWithColor);

					expect(logger.warning).toHaveBeenCalledWith('Board import card colour request failed', {
						status: error.response?.status,
						code: error.code,
					});
				});
			});

			describe.each([
				[
					'the token is not valid',
					axiosErrorFactory.build({ response: axiosResponseFactory.build({ status: HttpStatus.UNAUTHORIZED }) }),
				],
				[
					'the request fails without a response of the API',
					axiosErrorFactory.build({ response: undefined, code: 'ECONNABORTED' }),
				],
				[
					'the API is not available',
					axiosErrorFactory.build({
						response: axiosResponseFactory.build({ status: HttpStatus.SERVICE_UNAVAILABLE }),
					}),
				],
				[
					'the API limits the requests',
					axiosErrorFactory.build({ response: axiosResponseFactory.build({ status: HttpStatus.TOO_MANY_REQUESTS }) }),
				],
			])('when %s', (_, error) => {
				it('should pass the error and store no checkpoint for the card', async () => {
					const { session, job, planWithColor } = setup(error);

					await expect(service.export(job, session, planWithColor)).rejects.toBe(error);

					expect(repo.closeOpenCard).not.toHaveBeenCalled();
				});
			});
		});

		describe('when the response for a new card has not all elements', () => {
			const setup = () => {
				const { token, session } = setupSession();
				const job = boardImportJobFactory.build();
				const card = buildCard(undefined, [newId()]);
				const newElementId = newId();

				boardsClient.createBoard.mockResolvedValueOnce({ id: newId() });
				boardsClient.createBoardColumn.mockResolvedValueOnce(buildColumn()).mockResolvedValueOnce(buildColumn());
				columnClient.createCard
					.mockResolvedValueOnce(card)
					.mockResolvedValueOnce(buildCard(undefined, []))
					.mockResolvedValueOnce(buildCard(undefined, [newId()]));
				cardClient.createCardElement.mockResolvedValueOnce(
					createMock<CardControllerCreateElement201Response>({ id: newElementId })
				);

				return { token, session, job, card, newElementId };
			};

			it('should create the element that the card does not have and write the text into it', async () => {
				const { token, session, job, card, newElementId } = setup();

				await service.export(job, session, plan);

				expect(cardClient.createCardElement.mock.calls).toEqual([
					[token, card.id, { type: ContentElementType.RICH_TEXT }],
				]);
				expect(cardClient.updateCardElement).toHaveBeenCalledWith(token, newElementId, textParams(text2));
			});
		});

		describe('when a card of the plan has links', () => {
			const setup = () => {
				const { token, session } = setupSession();
				const job = boardImportJobFactory.build();
				const linkUrl = 'https://example.com/page';
				const planWithLink = boardPlanFactory.build({
					columns: [
						{
							title: 'Column',
							cards: [
								{
									title: 'Card',
									elements: [
										{ type: PlannedElementType.TEXT, html: text1 },
										{ type: PlannedElementType.LINK, url: linkUrl },
									],
								},
							],
						},
					],
				});
				const column = buildColumn();
				const card = buildCard(undefined, [newId(), newId()]);
				const [textElement, linkElement] = card.elements;
				const content = { url: linkUrl, title: 'Page', description: 'Description', imageUrl: '', originalImageUrl: '' };
				const linkParams = { data: { type: ContentElementType.LINK, content } };

				boardsClient.createBoard.mockResolvedValueOnce({ id: newId() });
				boardsClient.createBoardColumn.mockResolvedValueOnce(column);
				columnClient.createCard.mockResolvedValueOnce(card);
				linkPreviewService.buildLinkContent.mockResolvedValueOnce(content);

				return { token, session, job, linkUrl, planWithLink, column, card, textElement, linkElement, linkParams };
			};

			it('should create the card with an empty element of the type of each planned element', async () => {
				const { token, session, job, planWithLink, column } = setup();

				await service.export(job, session, planWithLink);

				expect(columnClient.createCard).toHaveBeenCalledWith(token, column.id, {
					requiredEmptyElements: [ContentElementType.RICH_TEXT, ContentElementType.LINK],
				});
			});

			it('should build the content of the link for its element', async () => {
				const { session, job, linkUrl, planWithLink, linkElement } = setup();

				await service.export(job, session, planWithLink);

				expect(linkPreviewService.buildLinkContent.mock.calls).toEqual([[linkElement.id, linkUrl, session]]);
			});

			it('should write the text and the link into the elements at their positions', async () => {
				const { token, session, job, planWithLink, textElement, linkElement, linkParams } = setup();

				await service.export(job, session, planWithLink);

				expect(cardClient.updateCardElement.mock.calls).toEqual([
					[token, textElement.id, textParams(text1)],
					[token, linkElement.id, linkParams],
				]);
			});

			it('should store the number of written elements after the link is written', async () => {
				const { session, job, planWithLink } = setup();

				await service.export(job, session, planWithLink);

				expect(repo.setWrittenElements.mock.calls).toEqual([[job.id, job.attempts, 0, 2, []]]);
				expect(cardClient.updateCardElement.mock.invocationCallOrder[1]).toBeLessThan(
					repo.setWrittenElements.mock.invocationCallOrder[0]
				);
			});

			it('should store the checkpoint of the card', async () => {
				const { session, job, planWithLink, card } = setup();

				await service.export(job, session, planWithLink);

				expect(repo.closeOpenCard).toHaveBeenCalledWith(job.id, job.attempts, 0, card.id);
			});
		});

		describe('when the response for a new card with a link has no elements', () => {
			const setup = () => {
				const { token, session } = setupSession();
				const job = boardImportJobFactory.build();
				const linkUrl = 'https://example.com/page';
				const planWithLink = boardPlanFactory.build({
					columns: [
						{
							title: 'Column',
							cards: [{ title: 'Card', elements: [{ type: PlannedElementType.LINK, url: linkUrl }] }],
						},
					],
				});
				const card = buildCard(undefined, []);
				const newElementId = newId();

				boardsClient.createBoard.mockResolvedValueOnce({ id: newId() });
				boardsClient.createBoardColumn.mockResolvedValueOnce(buildColumn());
				columnClient.createCard.mockResolvedValueOnce(card);
				cardClient.createCardElement.mockResolvedValueOnce(
					createMock<CardControllerCreateElement201Response>({ id: newElementId })
				);

				return { token, session, job, linkUrl, planWithLink, card, newElementId };
			};

			it('should create a link element and build the content of the link for it', async () => {
				const { token, session, job, linkUrl, planWithLink, card, newElementId } = setup();

				await service.export(job, session, planWithLink);

				expect(cardClient.createCardElement.mock.calls).toEqual([[token, card.id, { type: ContentElementType.LINK }]]);
				expect(linkPreviewService.buildLinkContent).toHaveBeenCalledWith(newElementId, linkUrl, session);
			});
		});

		describe('when files of the plan have a caption or an alternative text', () => {
			const setup = () => {
				const { token, session } = setupSession();
				const job = boardImportJobFactory.build();
				const type = PlannedElementType.FILE;
				const url = 'https://files.example/1';
				const caption = 'A photo';
				const alternativeText = 'A bat';
				const fileWithBoth: PlannedFileElement = { type, url, name: 'photo.jpg', caption, alternativeText };
				const fileWithAlternativeText: PlannedFileElement = { type, url, name: '', alternativeText };
				const planWithFiles = boardPlanFactory.build({
					columns: [{ title: 'Column', cards: [{ title: 'Card', elements: [fileWithBoth, fileWithAlternativeText] }] }],
				});
				const card = buildCard(undefined, [newId(), newId()]);
				const expectedUpdates = [
					[token, card.elements[0].id, fileParams(caption, alternativeText)],
					[token, card.elements[1].id, fileParams('', alternativeText)],
				];
				boardsClient.createBoard.mockResolvedValueOnce({ id: newId() });
				boardsClient.createBoardColumn.mockResolvedValueOnce(buildColumn());
				columnClient.createCard.mockResolvedValueOnce(card);
				fileTransferService.transfer.mockResolvedValueOnce({}).mockResolvedValueOnce({});

				return { session, job, planWithFiles, expectedUpdates };
			};

			it('should set the caption and the alternative text of the plan and not the file name', async () => {
				const { session, job, planWithFiles, expectedUpdates } = setup();

				await service.export(job, session, planWithFiles);

				expect(cardClient.updateCardElement.mock.calls).toEqual(expectedUpdates);
			});
		});

		describe('when a card of the plan has files', () => {
			const setup = () => {
				const { token, session } = setupSession();
				const job = boardImportJobFactory.build();
				const type = PlannedElementType.FILE;
				const namedFile: PlannedFileElement = {
					type,
					url: 'https://files.example/1',
					name: 'photo.jpg',
					mimeType: 'image/jpeg',
				};
				const fileWithoutName: PlannedFileElement = { type, url: 'https://files.example/2', name: '' };
				const planWithFiles = boardPlanFactory.build({
					columns: [
						{
							title: 'Column',
							cards: [
								{
									title: 'Card',
									elements: [namedFile, fileWithoutName],
								},
							],
						},
					],
				});
				const column = buildColumn();
				const card = buildCard(undefined, [newId(), newId()]);
				const [namedElement, elementWithoutName] = card.elements;
				const expectedTransfers = [
					[job, namedElement.id, namedFile, session],
					[job, elementWithoutName.id, fileWithoutName, session],
				];
				boardsClient.createBoard.mockResolvedValueOnce({ id: newId() });
				boardsClient.createBoardColumn.mockResolvedValueOnce(column);
				columnClient.createCard.mockResolvedValueOnce(card);
				fileTransferService.transfer.mockResolvedValueOnce({}).mockResolvedValueOnce({});

				return { token, session, job, planWithFiles, column, card, namedElement, namedFile, expectedTransfers };
			};

			it('should create the card with an empty file element for each file', async () => {
				const { token, session, job, planWithFiles, column } = setup();

				await service.export(job, session, planWithFiles);

				expect(columnClient.createCard).toHaveBeenCalledWith(token, column.id, {
					requiredEmptyElements: [ContentElementType.FILE, ContentElementType.FILE],
				});
			});

			it('should transfer each file to its element', async () => {
				const { session, job, planWithFiles, expectedTransfers } = setup();

				await service.export(job, session, planWithFiles);

				expect(fileTransferService.transfer.mock.calls).toEqual(expectedTransfers);
			});

			it('should set only a file name that is not empty as the caption, with an empty alternative text', async () => {
				const { token, session, job, planWithFiles, namedElement, namedFile } = setup();

				await service.export(job, session, planWithFiles);

				expect(cardClient.updateCardElement.mock.calls).toEqual([[token, namedElement.id, captionParams(namedFile)]]);
			});

			it('should set the caption after the transfer of the file', async () => {
				const { session, job, planWithFiles } = setup();

				await service.export(job, session, planWithFiles);

				const [firstTransfer] = fileTransferService.transfer.mock.invocationCallOrder;
				const [caption] = cardClient.updateCardElement.mock.invocationCallOrder;
				expect(firstTransfer).toBeLessThan(caption);
			});

			it('should store the checkpoint of the card', async () => {
				const { session, job, planWithFiles, card } = setup();

				await service.export(job, session, planWithFiles);

				expect(repo.closeOpenCard).toHaveBeenCalledWith(job.id, job.attempts, 0, card.id);
			});
		});

		describe('when a file is not transferred', () => {
			const setup = () => {
				const { token, session } = setupSession();
				const job = boardImportJobFactory.build();
				const text: PlannedElement = { type: PlannedElementType.TEXT, html: text1 };
				const missingFile: PlannedFileElement = {
					type: PlannedElementType.FILE,
					url: 'https://files.example/1',
					name: 'large.mp4',
				};
				const storedFile: PlannedFileElement = {
					type: PlannedElementType.FILE,
					url: 'https://files.example/2',
					name: 'photo.jpg',
				};
				const planWithFiles = boardPlanFactory.build({
					columns: [{ title: 'Column', cards: [{ title: 'Card', elements: [text, missingFile, storedFile] }] }],
				});
				const card = buildCard(undefined, [newId(), newId(), newId()]);
				const [, missingElement, storedElement] = card.elements;
				const missingElementPosition = 1;
				const linkElementId = newId();
				const transferFailure = BoardImportFileTransferFailure.TOO_LARGE;
				const expectedNote: BoardImportNote = {
					type: BoardImportNoteType.FILE_REPLACED_BY_LINK,
					sectionTitle: 'Column',
					cardTitle: 'Card',
					elementType: PlannedElementType.FILE,
				};
				const content = {
					url: missingFile.url,
					title: missingFile.name,
					description: '',
					imageUrl: '',
					originalImageUrl: '',
				};
				const expectedLinkParams = { data: { type: ContentElementType.LINK, content } };

				boardsClient.createBoard.mockResolvedValueOnce({ id: newId() });
				boardsClient.createBoardColumn.mockResolvedValueOnce(buildColumn());
				columnClient.createCard.mockResolvedValueOnce(card);
				fileTransferService.transfer.mockResolvedValueOnce({ failure: transferFailure }).mockResolvedValueOnce({});
				cardClient.getAllBoardCardsByIds.mockResolvedValueOnce({ data: [card] });
				cardClient.createCardElement.mockResolvedValueOnce(
					createMock<CardControllerCreateElement201Response>({ id: linkElementId })
				);

				return {
					token,
					session,
					job,
					planWithFiles,
					card,
					missingFile,
					missingElement,
					missingElementPosition,
					storedElement,
					storedFile,
					linkElementId,
					expectedNote,
					expectedLinkParams,
					transferFailure,
				};
			};

			it('should create a link element at the position of the file element', async () => {
				const { token, session, job, planWithFiles, card, missingElementPosition } = setup();

				await service.export(job, session, planWithFiles);

				expect(cardClient.getAllBoardCardsByIds).toHaveBeenCalledWith(token, [card.id]);
				expect(cardClient.createCardElement.mock.calls).toEqual([
					[token, card.id, { type: ContentElementType.LINK, toPosition: missingElementPosition }],
				]);
			});

			it('should set the address of the file as the link, with the file name as the title and no preview', async () => {
				const { token, session, job, planWithFiles, linkElementId, expectedLinkParams } = setup();

				await service.export(job, session, planWithFiles);

				expect(linkPreviewService.buildLinkContent).not.toHaveBeenCalled();
				expect(cardClient.updateCardElement).toHaveBeenCalledWith(token, linkElementId, expectedLinkParams);
			});

			it('should delete the element of the file', async () => {
				const { token, session, job, planWithFiles, missingElement } = setup();

				await service.export(job, session, planWithFiles);

				expect(cardClient.deleteCardElement.mock.calls).toEqual([[token, missingElement.id]]);
			});

			it('should set the caption of the stored file and no caption of the other file', async () => {
				const { token, session, job, planWithFiles, missingElement, storedElement, storedFile } = setup();

				await service.export(job, session, planWithFiles);

				expect(cardClient.updateCardElement).toHaveBeenCalledWith(token, storedElement.id, captionParams(storedFile));
				expect(cardClient.updateCardElement).not.toHaveBeenCalledWith(token, missingElement.id, expect.anything());
			});

			it('should log the transfer failure', async () => {
				const { session, job, planWithFiles, transferFailure } = setup();

				await service.export(job, session, planWithFiles);

				expect(logger.warning).toHaveBeenCalledWith('Board import file not transferred', {
					jobId: job.id,
					transferFailure,
				});
			});

			it('should store a note after the link is written and before the element is deleted', async () => {
				const { token, session, job, planWithFiles, linkElementId, expectedNote, expectedLinkParams } = setup();

				await service.export(job, session, planWithFiles);

				expect(repo.setWrittenElements.mock.calls).toEqual([
					[job.id, job.attempts, 0, 2, [expectedNote]],
					[job.id, job.attempts, 0, 3, []],
				]);
				const linkUpdateIndex = cardClient.updateCardElement.mock.calls.findIndex((call) => call[1] === linkElementId);
				expect(cardClient.updateCardElement.mock.calls[linkUpdateIndex]).toEqual([
					token,
					linkElementId,
					expectedLinkParams,
				]);
				const [noteOrder] = repo.setWrittenElements.mock.invocationCallOrder;
				expect(cardClient.updateCardElement.mock.invocationCallOrder[linkUpdateIndex]).toBeLessThan(noteOrder);
				expect(noteOrder).toBeLessThan(cardClient.deleteCardElement.mock.invocationCallOrder[0]);
			});

			it('should store the checkpoint of the card', async () => {
				const { session, job, planWithFiles, card } = setup();

				await service.export(job, session, planWithFiles);

				expect(repo.closeOpenCard).toHaveBeenCalledWith(job.id, job.attempts, 0, card.id);
			});
		});

		describe.each([
			{ case: 'the card does not have the file element anymore', isCardMissing: false },
			{ case: 'the card is not found', isCardMissing: true },
		])('when a file is not transferred and $case', ({ isCardMissing }) => {
			const setup = () => {
				const { token, session } = setupSession();
				const job = boardImportJobFactory.build();
				const file: PlannedFileElement = {
					type: PlannedElementType.FILE,
					url: 'https://files.example/1',
					name: '',
				};
				const planWithFile = boardPlanFactory.build({
					columns: [{ title: 'Column', cards: [{ title: 'Card', elements: [file] }] }],
				});
				const card = buildCard(undefined, [newId()]);
				const linkElementId = newId();
				const content = { url: file.url, title: '', description: '', imageUrl: '', originalImageUrl: '' };

				boardsClient.createBoard.mockResolvedValueOnce({ id: newId() });
				boardsClient.createBoardColumn.mockResolvedValueOnce(buildColumn());
				columnClient.createCard.mockResolvedValueOnce(card);
				fileTransferService.transfer.mockResolvedValueOnce({ failure: BoardImportFileTransferFailure.TIME_LIMIT });
				cardClient.getAllBoardCardsByIds.mockResolvedValueOnce({
					data: isCardMissing ? [] : [buildCard(undefined, [newId()])],
				});
				cardClient.createCardElement.mockResolvedValueOnce(
					createMock<CardControllerCreateElement201Response>({ id: linkElementId })
				);

				return { token, session, job, planWithFile, card, linkElementId, content };
			};

			it('should create the link element at the end of the card', async () => {
				const { token, session, job, planWithFile, card } = setup();

				await service.export(job, session, planWithFile);

				expect(cardClient.createCardElement.mock.calls).toEqual([[token, card.id, { type: ContentElementType.LINK }]]);
			});

			it('should set an empty title for a file without a name', async () => {
				const { token, session, job, planWithFile, linkElementId, content } = setup();

				await service.export(job, session, planWithFile);

				expect(cardClient.updateCardElement).toHaveBeenCalledWith(token, linkElementId, {
					data: { type: ContentElementType.LINK, content },
				});
			});
		});

		describe('when a file with a caption is not transferred', () => {
			const setup = () => {
				const { token, session } = setupSession();
				const job = boardImportJobFactory.build();
				const file: PlannedFileElement = {
					type: PlannedElementType.FILE,
					url: 'https://files.example/1',
					name: 'large.mp4',
					caption: 'A video',
				};
				const planWithFile = boardPlanFactory.build({
					columns: [{ title: 'Column', cards: [{ title: 'Card', elements: [file] }] }],
				});
				const card = buildCard(undefined, [newId()]);
				const linkElementId = newId();
				const content = { url: file.url, title: file.caption, description: '', imageUrl: '', originalImageUrl: '' };

				boardsClient.createBoard.mockResolvedValueOnce({ id: newId() });
				boardsClient.createBoardColumn.mockResolvedValueOnce(buildColumn());
				columnClient.createCard.mockResolvedValueOnce(card);
				fileTransferService.transfer.mockResolvedValueOnce({ failure: BoardImportFileTransferFailure.TOO_LARGE });
				cardClient.getAllBoardCardsByIds.mockResolvedValueOnce({ data: [card] });
				cardClient.createCardElement.mockResolvedValueOnce(
					createMock<CardControllerCreateElement201Response>({ id: linkElementId })
				);

				return { token, session, job, planWithFile, linkElementId, content };
			};

			it('should set the caption as the title of the link', async () => {
				const { token, session, job, planWithFile, linkElementId, content } = setup();

				await service.export(job, session, planWithFile);

				expect(cardClient.updateCardElement).toHaveBeenCalledWith(token, linkElementId, {
					data: { type: ContentElementType.LINK, content },
				});
			});
		});

		describe('when the source does not give a file', () => {
			const setup = () => {
				const { token, session } = setupSession();
				const job = boardImportJobFactory.build();
				const file: PlannedFileElement = {
					type: PlannedElementType.FILE,
					url: 'https://files.example/1',
					name: 'photo.jpg',
				};
				const planWithFile = boardPlanFactory.build({
					columns: [{ title: 'Column', cards: [{ title: 'Card', elements: [file] }] }],
				});
				const card = buildCard(undefined, [newId()]);
				const [element] = card.elements;
				const expectedNote: BoardImportNote = {
					type: BoardImportNoteType.ELEMENT_LEFT_OUT,
					sectionTitle: 'Column',
					cardTitle: 'Card',
					elementType: PlannedElementType.FILE,
				};

				boardsClient.createBoard.mockResolvedValueOnce({ id: newId() });
				boardsClient.createBoardColumn.mockResolvedValueOnce(buildColumn());
				columnClient.createCard.mockResolvedValueOnce(card);
				fileTransferService.transfer.mockResolvedValueOnce({ failure: BoardImportFileTransferFailure.NOT_AVAILABLE });

				return { token, session, job, planWithFile, element, expectedNote };
			};

			it('should delete the element of the file and create no link element', async () => {
				const { token, session, job, planWithFile, element } = setup();

				await service.export(job, session, planWithFile);

				expect(cardClient.deleteCardElement.mock.calls).toEqual([[token, element.id]]);
				expect(cardClient.createCardElement).not.toHaveBeenCalled();
			});

			it('should store a note that the file is left out', async () => {
				const { session, job, planWithFile, expectedNote } = setup();

				await service.export(job, session, planWithFile);

				expect(repo.setWrittenElements.mock.calls).toEqual([[job.id, job.attempts, 0, 1, [expectedNote]]]);
			});
		});

		describe('when a file is not transferred and its address is not permitted as a link', () => {
			const setup = () => {
				const { token, session } = setupSession();
				const job = boardImportJobFactory.build();
				const file: PlannedFileElement = {
					type: PlannedElementType.FILE,
					url: 'ftp://files.example/1',
					name: 'photo.jpg',
				};
				const planWithFile = boardPlanFactory.build({
					columns: [{ title: 'Column', cards: [{ title: 'Card', elements: [file] }] }],
				});
				const card = buildCard(undefined, [newId()]);
				const [element] = card.elements;
				const transferFailure = BoardImportFileTransferFailure.REFUSED;
				const expectedNote: BoardImportNote = {
					type: BoardImportNoteType.ELEMENT_LEFT_OUT,
					sectionTitle: 'Column',
					cardTitle: 'Card',
					elementType: PlannedElementType.FILE,
				};

				boardsClient.createBoard.mockResolvedValueOnce({ id: newId() });
				boardsClient.createBoardColumn.mockResolvedValueOnce(buildColumn());
				columnClient.createCard.mockResolvedValueOnce(card);
				fileTransferService.transfer.mockResolvedValueOnce({ failure: transferFailure });

				return { token, session, job, planWithFile, element, expectedNote };
			};

			it('should delete the element of the file and create no link element', async () => {
				const { token, session, job, planWithFile, element } = setup();

				await service.export(job, session, planWithFile);

				expect(cardClient.deleteCardElement.mock.calls).toEqual([[token, element.id]]);
				expect(cardClient.createCardElement).not.toHaveBeenCalled();
			});

			it('should store a note that the file is left out', async () => {
				const { session, job, planWithFile, expectedNote } = setup();

				await service.export(job, session, planWithFile);

				expect(repo.setWrittenElements.mock.calls).toEqual([[job.id, job.attempts, 0, 1, [expectedNote]]]);
			});
		});

		describe('when a card of the plan has an H5P file', () => {
			const setup = (title?: string, caption?: string) => {
				const { token, session } = setupSession();
				const job = boardImportJobFactory.build();
				const file: PlannedFileElement = {
					type: PlannedElementType.FILE,
					url: 'https://files.example/1',
					name: 'exercise.h5p',
					isH5p: true,
					...(caption !== undefined && { caption }),
				};
				const planWithFile = boardPlanFactory.build({
					columns: [
						{
							title: 'Column',
							cards: [{ title: 'Card', elements: [file] }],
						},
					],
				});
				const card = buildCard(undefined, [newId()]);
				const [fileElement] = card.elements;
				const expectedNote: BoardImportNote = {
					type: BoardImportNoteType.ELEMENT_SIMPLIFIED,
					sectionTitle: 'Column',
					cardTitle: 'Card',
					elementType: PlannedElementType.FILE,
					elementKind: H5P_ELEMENT_KIND,
				};

				boardsClient.createBoard.mockResolvedValueOnce({ id: newId() });
				boardsClient.createBoardColumn.mockResolvedValueOnce(buildColumn());
				columnClient.createCard.mockResolvedValueOnce(card);
				h5pImportService.canImport.mockReturnValueOnce(false);
				fileTransferService.transfer.mockResolvedValueOnce(title === undefined ? {} : { title });

				return { token, session, job, planWithFile, file, fileElement, expectedNote };
			};

			it('should set the title that the file names as the caption', async () => {
				const title = 'Title of the exercise';
				const { token, session, job, planWithFile, fileElement } = setup(title);

				await service.export(job, session, planWithFile);

				expect(cardClient.updateCardElement.mock.calls).toEqual([
					[token, fileElement.id, captionParams({ name: title })],
				]);
			});

			it('should set the caption of the source and not the title when the source has a caption', async () => {
				const caption = 'Caption of the source';
				const { token, session, job, planWithFile, fileElement } = setup('Title of the exercise', caption);

				await service.export(job, session, planWithFile);

				expect(cardClient.updateCardElement).toHaveBeenLastCalledWith(token, fileElement.id, fileParams(caption, ''));
			});

			it('should set the file name as the caption when the file names no title', async () => {
				const { token, session, job, planWithFile, file, fileElement } = setup();

				await service.export(job, session, planWithFile);

				expect(cardClient.updateCardElement).toHaveBeenLastCalledWith(token, fileElement.id, captionParams(file));
			});

			it('should store a note that the content is only a file and delete no element', async () => {
				const { session, job, planWithFile, expectedNote } = setup();

				await service.export(job, session, planWithFile);

				expect(repo.setWrittenElements.mock.calls).toEqual([[job.id, job.attempts, 0, 1, [expectedNote]]]);
				expect(cardClient.deleteCardElement).not.toHaveBeenCalled();
			});

			it('should not use the H5P service when it cannot import the file', async () => {
				const { session, job, planWithFile } = setup();

				await service.export(job, session, planWithFile);

				expect(h5pImportService.import).not.toHaveBeenCalled();
				expect(cardClient.createCardElement).not.toHaveBeenCalled();
			});
		});

		describe('when the H5P service can import an H5P file of a card', () => {
			const setup = (contentId: string | undefined) => {
				const { token, session } = setupSession();
				const job = boardImportJobFactory.build();
				const file: PlannedFileElement = {
					type: PlannedElementType.FILE,
					url: 'https://files.example/1',
					name: 'exercise.h5p',
					isH5p: true,
				};
				const elements: PlannedElement[] = [{ type: PlannedElementType.TEXT, html: text1 }, file];
				const planWithFile = boardPlanFactory.build({
					columns: [{ title: 'Column', cards: [{ title: 'Card', elements }] }],
				});
				const card = buildCard(undefined, [newId(), newId()]);
				const [, fileElement] = card.elements;
				const fileElementPosition = 1;
				const h5pElementId = newId();
				const expectedNote: BoardImportNote = {
					type: BoardImportNoteType.ELEMENT_SIMPLIFIED,
					sectionTitle: 'Column',
					cardTitle: 'Card',
					elementType: PlannedElementType.FILE,
					elementKind: H5P_ELEMENT_KIND,
				};

				boardsClient.createBoard.mockResolvedValueOnce({ id: newId() });
				boardsClient.createBoardColumn.mockResolvedValueOnce(buildColumn());
				columnClient.createCard.mockResolvedValueOnce(card);
				h5pImportService.canImport.mockReturnValueOnce(true);
				cardClient.getAllBoardCardsByIds.mockResolvedValueOnce({ data: [card] });
				cardClient.createCardElement.mockResolvedValueOnce(
					createMock<CardControllerCreateElement201Response>({ id: h5pElementId })
				);
				h5pImportService.import.mockResolvedValueOnce(contentId);
				fileTransferService.transfer.mockResolvedValueOnce({});

				return {
					token,
					session,
					job,
					planWithFile,
					card,
					file,
					fileElement,
					fileElementPosition,
					h5pElementId,
					expectedNote,
				};
			};

			describe('when the H5P service saves the content', () => {
				it('should create an H5P element at the place of the file element and import the file for it', async () => {
					const { token, session, job, planWithFile, card, file, fileElementPosition, h5pElementId } = setup(newId());

					await service.export(job, session, planWithFile);

					expect(cardClient.createCardElement.mock.calls).toEqual([
						[token, card.id, { type: ContentElementType.H5P, toPosition: fileElementPosition }],
					]);
					expect(h5pImportService.import.mock.calls).toEqual([[job, h5pElementId, file, session]]);
				});

				it('should set the content of the H5P element and transfer no file', async () => {
					const contentId = newId();
					const { token, session, job, planWithFile, h5pElementId } = setup(contentId);

					await service.export(job, session, planWithFile);

					expect(cardClient.updateCardElement).toHaveBeenCalledWith(token, h5pElementId, {
						data: { type: ContentElementType.H5P, content: { contentId } },
					});
					expect(fileTransferService.transfer).not.toHaveBeenCalled();
				});

				it('should store the written element without a note, then delete the file element', async () => {
					const { token, session, job, planWithFile, fileElement } = setup(newId());

					await service.export(job, session, planWithFile);

					expect(repo.setWrittenElements.mock.calls).toEqual([[job.id, job.attempts, 0, 2, []]]);
					expect(cardClient.deleteCardElement.mock.calls).toEqual([[token, fileElement.id]]);
					expect(repo.setWrittenElements.mock.invocationCallOrder[0]).toBeLessThan(
						cardClient.deleteCardElement.mock.invocationCallOrder[0]
					);
				});
			});

			describe('when the H5P service does not take the file', () => {
				it('should delete the H5P element and transfer the file to the file element', async () => {
					const { token, session, job, planWithFile, file, fileElement, h5pElementId } = setup(undefined);

					await service.export(job, session, planWithFile);

					expect(cardClient.deleteCardElement.mock.calls).toEqual([[token, h5pElementId]]);
					expect(fileTransferService.transfer.mock.calls).toEqual([[job, fileElement.id, file, session]]);
				});

				it('should store the note that the content is only a file', async () => {
					const { session, job, planWithFile, expectedNote } = setup(undefined);

					await service.export(job, session, planWithFile);

					expect(repo.setWrittenElements.mock.calls).toEqual([[job.id, job.attempts, 0, 2, [expectedNote]]]);
				});
			});
		});

		describe('when an open card has an H5P file', () => {
			const file: PlannedFileElement = {
				type: PlannedElementType.FILE,
				url: 'https://files.example/1',
				name: 'exercise.h5p',
				isH5p: true,
			};
			const planWithFile = boardPlanFactory.build({
				columns: [{ title: 'Column', cards: [{ title: 'Card', elements: [file] }] }],
			});

			const setup = (
				elementBefore: { type: ContentElementType; content: object } | undefined,
				{ canImport = true, isStoredH5pElement = false } = {}
			) => {
				const { token, session } = setupSession();
				const cardId = newId();
				const fileElementId = newId();
				const elementBeforeId = newId();
				const job = boardImportJobFactory.build({
					boardId: newId(),
					checkpoints: [
						{
							columnId: newId(),
							cardIds: [],
							notes: [],
							openCard: {
								cardId,
								elementIds: [fileElementId],
								writtenElements: 0,
								...(isStoredH5pElement && { h5pElement: { elementIndex: 0, elementId: elementBeforeId } }),
							},
						},
					],
				});
				const card = buildCard(undefined, [fileElementId]);
				if (elementBefore !== undefined) {
					card.elements.unshift(
						createMock<CardResponse['elements'][number]>({ id: elementBeforeId, ...elementBefore })
					);
				}
				const newH5pElementId = newId();
				const contentId = newId();

				boardsClient.getBoardSkeletonById.mockResolvedValueOnce(createMock<BoardResponse>());
				h5pImportService.canImport.mockReturnValueOnce(canImport);
				cardClient.getAllBoardCardsByIds.mockResolvedValue({ data: [card] });
				cardClient.createCardElement.mockResolvedValueOnce(
					createMock<CardControllerCreateElement201Response>({ id: newH5pElementId })
				);
				h5pImportService.import.mockResolvedValueOnce(contentId);

				return { token, session, job, fileElementId, elementBeforeId, newH5pElementId, contentId };
			};

			describe('when an attempt before set the content of the H5P element', () => {
				it('should not import the file again, and delete the file element', async () => {
					const { token, session, job, fileElementId } = setup(
						{ type: ContentElementType.H5P, content: { contentId: newId() } },
						{ isStoredH5pElement: true }
					);

					await service.export(job, session, planWithFile);

					expect(h5pImportService.import).not.toHaveBeenCalled();
					expect(cardClient.createCardElement).not.toHaveBeenCalled();
					expect(repo.setWrittenElements.mock.calls).toEqual([[job.id, job.attempts, 0, 1, []]]);
					expect(cardClient.deleteCardElement.mock.calls).toEqual([[token, fileElementId]]);
				});
			});

			describe('when the H5P element with content before the file element is not the stored one', () => {
				it('should keep that H5P element of another file and import the file for a new H5P element', async () => {
					const { token, session, job, fileElementId, newH5pElementId, contentId } = setup({
						type: ContentElementType.H5P,
						content: { contentId: newId() },
					});

					await service.export(job, session, planWithFile);

					expect(h5pImportService.import.mock.calls).toEqual([[job, newH5pElementId, file, session]]);
					expect(cardClient.updateCardElement).toHaveBeenCalledWith(token, newH5pElementId, {
						data: { type: ContentElementType.H5P, content: { contentId } },
					});
					expect(cardClient.deleteCardElement.mock.calls).toEqual([[token, fileElementId]]);
				});
			});

			describe('when an attempt before created the H5P element and did not set its content', () => {
				it.each([{ contentId: null }, {}])('should import the file for that H5P element (%o)', async (content) => {
					const { token, session, job, elementBeforeId, contentId } = setup({
						type: ContentElementType.H5P,
						content,
					});

					await service.export(job, session, planWithFile);

					expect(cardClient.createCardElement).not.toHaveBeenCalled();
					expect(h5pImportService.import.mock.calls).toEqual([[job, elementBeforeId, file, session]]);
					expect(cardClient.updateCardElement).toHaveBeenCalledWith(token, elementBeforeId, {
						data: { type: ContentElementType.H5P, content: { contentId } },
					});
				});
			});

			describe('when an attempt before reused the H5P element and did not store it', () => {
				it('should store the H5P element in the open card before the import', async () => {
					const { session, job, elementBeforeId } = setup({ type: ContentElementType.H5P, content: {} });

					await service.export(job, session, planWithFile);

					expect(repo.setOpenCardH5pElement.mock.calls).toEqual([
						[job.id, job.attempts, 0, { elementIndex: 0, elementId: elementBeforeId }],
					]);
					expect(repo.setOpenCardH5pElement.mock.invocationCallOrder[0]).toBeLessThan(
						h5pImportService.import.mock.invocationCallOrder[0]
					);
				});
			});

			describe('when the H5P element without content is the stored one', () => {
				it('should not store it again', async () => {
					const { session, job } = setup({ type: ContentElementType.H5P, content: {} }, { isStoredH5pElement: true });

					await service.export(job, session, planWithFile);

					expect(repo.setOpenCardH5pElement).not.toHaveBeenCalled();
				});
			});

			describe('when an attempt before created a link for the file', () => {
				it('should delete the link before it creates the H5P element', async () => {
					const { token, session, job, fileElementId, elementBeforeId, newH5pElementId } = setup({
						type: ContentElementType.LINK,
						content: { url: '', title: '' },
					});

					await service.export(job, session, planWithFile);

					expect(cardClient.deleteCardElement.mock.calls).toEqual([
						[token, elementBeforeId],
						[token, fileElementId],
					]);
					expect(cardClient.deleteCardElement.mock.invocationCallOrder[0]).toBeLessThan(
						cardClient.createCardElement.mock.invocationCallOrder[0]
					);
					expect(h5pImportService.import.mock.calls).toEqual([[job, newH5pElementId, file, session]]);
				});
			});

			describe('when the card has no element of an attempt before', () => {
				it('should create the H5P element and import the file for it', async () => {
					const { session, job, newH5pElementId } = setup(undefined);

					await service.export(job, session, planWithFile);

					expect(h5pImportService.import.mock.calls).toEqual([[job, newH5pElementId, file, session]]);
				});

				it('should store the H5P element in the open card before the import', async () => {
					const { session, job, newH5pElementId } = setup(undefined);

					await service.export(job, session, planWithFile);

					expect(repo.setOpenCardH5pElement.mock.calls).toEqual([
						[job.id, job.attempts, 0, { elementIndex: 0, elementId: newH5pElementId }],
					]);
					expect(repo.setOpenCardH5pElement.mock.invocationCallOrder[0]).toBeLessThan(
						h5pImportService.import.mock.invocationCallOrder[0]
					);
				});
			});

			describe('when the H5P service cannot import the file in this attempt', () => {
				describe('when an attempt before set the content of the H5P element', () => {
					it('should keep the H5P element, transfer no file and delete the file element', async () => {
						const { token, session, job, fileElementId } = setup(
							{ type: ContentElementType.H5P, content: { contentId: newId() } },
							{ canImport: false, isStoredH5pElement: true }
						);

						await service.export(job, session, planWithFile);

						expect(fileTransferService.transferIfMissing).not.toHaveBeenCalled();
						expect(repo.setWrittenElements.mock.calls).toEqual([[job.id, job.attempts, 0, 1, []]]);
						expect(cardClient.deleteCardElement.mock.calls).toEqual([[token, fileElementId]]);
					});
				});

				describe('when an attempt before created the H5P element and did not set its content', () => {
					it('should delete the H5P element and transfer the file to the file element', async () => {
						const { token, session, job, fileElementId, elementBeforeId } = setup(
							{ type: ContentElementType.H5P, content: { contentId: null } },
							{ canImport: false }
						);
						fileTransferService.transferIfMissing.mockResolvedValueOnce({});

						await service.export(job, session, planWithFile);

						expect(h5pImportService.import).not.toHaveBeenCalled();
						expect(cardClient.deleteCardElement.mock.calls).toEqual([[token, elementBeforeId]]);
						expect(fileTransferService.transferIfMissing.mock.calls).toEqual([[job, fileElementId, file, session]]);
					});
				});
			});
		});

		describe('when an H5P file is not transferred', () => {
			const setup = () => {
				const { token, session } = setupSession();
				const job = boardImportJobFactory.build();
				const file: PlannedFileElement = {
					type: PlannedElementType.FILE,
					url: 'https://files.example/1',
					name: 'exercise.h5p',
					isH5p: true,
				};
				const elements: PlannedElement[] = [{ type: PlannedElementType.TEXT, html: text1 }, file];
				const planWithFile = boardPlanFactory.build({
					columns: [{ title: 'Column', cards: [{ title: 'Card', elements }] }],
				});
				const card = buildCard(undefined, [newId(), newId()]);
				const [, fileElement] = card.elements;
				const expectedNote: BoardImportNote = {
					type: BoardImportNoteType.ELEMENT_LEFT_OUT,
					sectionTitle: 'Column',
					cardTitle: 'Card',
					elementType: PlannedElementType.FILE,
					elementKind: H5P_ELEMENT_KIND,
				};

				boardsClient.createBoard.mockResolvedValueOnce({ id: newId() });
				boardsClient.createBoardColumn.mockResolvedValueOnce(buildColumn());
				columnClient.createCard.mockResolvedValueOnce(card);
				h5pImportService.canImport.mockReturnValueOnce(false);
				fileTransferService.transfer.mockResolvedValueOnce({ failure: BoardImportFileTransferFailure.NOT_AVAILABLE });

				return { token, session, job, planWithFile, fileElement, expectedNote };
			};

			it('should delete only the element of the file', async () => {
				const { token, session, job, planWithFile, fileElement } = setup();

				await service.export(job, session, planWithFile);

				expect(cardClient.deleteCardElement.mock.calls).toEqual([[token, fileElement.id]]);
			});

			it('should store only the note that the file is left out, before it deletes the element', async () => {
				const { session, job, planWithFile, expectedNote } = setup();

				await service.export(job, session, planWithFile);

				expect(repo.setWrittenElements.mock.calls).toEqual([[job.id, job.attempts, 0, 2, [expectedNote]]]);
				const [noteOrder] = repo.setWrittenElements.mock.invocationCallOrder;
				const [deleteOrder] = cardClient.deleteCardElement.mock.invocationCallOrder;
				expect(noteOrder).toBeLessThan(deleteOrder);
			});
		});

		describe('when the transfer of a file fails', () => {
			const setup = () => {
				const { session } = setupSession();
				const job = boardImportJobFactory.build();
				const planWithFile = boardPlanFactory.build({
					columns: [
						{
							title: 'Column',
							cards: [
								{
									title: 'Card',
									elements: [{ type: PlannedElementType.FILE, url: 'https://files.example/1', name: 'photo.jpg' }],
								},
							],
						},
					],
				});
				const error = new Error('transfer failed');

				boardsClient.createBoard.mockResolvedValueOnce({ id: newId() });
				boardsClient.createBoardColumn.mockResolvedValueOnce(buildColumn());
				columnClient.createCard.mockResolvedValueOnce(buildCard(undefined, [newId()]));
				fileTransferService.transfer.mockRejectedValueOnce(error);

				return { session, job, planWithFile, error };
			};

			it('should pass the error, set no caption and store no checkpoint for the card', async () => {
				const { session, job, planWithFile, error } = setup();

				await expect(service.export(job, session, planWithFile)).rejects.toBe(error);

				expect(cardClient.updateCardElement).not.toHaveBeenCalled();
				expect(repo.closeOpenCard).not.toHaveBeenCalled();
			});
		});

		describe('when the content of a link cannot be built', () => {
			const setup = () => {
				const { session } = setupSession();
				const job = boardImportJobFactory.build();
				const planWithLink = boardPlanFactory.build({
					columns: [
						{
							title: 'Column',
							cards: [{ title: 'Card', elements: [{ type: PlannedElementType.LINK, url: 'https://example.com' }] }],
						},
					],
				});
				const error = new Error('request failed');

				boardsClient.createBoard.mockResolvedValueOnce({ id: newId() });
				boardsClient.createBoardColumn.mockResolvedValueOnce(buildColumn());
				columnClient.createCard.mockResolvedValueOnce(buildCard(undefined, [newId()]));
				linkPreviewService.buildLinkContent.mockRejectedValueOnce(error);

				return { session, job, planWithLink, error };
			};

			it('should pass the error and store no checkpoint for the card', async () => {
				const { session, job, planWithLink, error } = setup();

				await expect(service.export(job, session, planWithLink)).rejects.toBe(error);

				expect(repo.closeOpenCard).not.toHaveBeenCalled();
			});
		});

		describe('when a card of the plan has a collaborative text editor without a text of the source', () => {
			const setup = () => {
				const { token, session } = setupSession();
				const job = boardImportJobFactory.build();
				const planWithEditor = boardPlanFactory.build({
					columns: [
						{
							title: 'Column',
							cards: [
								{
									title: '',
									elements: [
										{ type: PlannedElementType.COLLABORATIVE_TEXT_EDITOR },
										{ type: PlannedElementType.TEXT, html: text1 },
									],
								},
							],
						},
					],
				});
				const column = buildColumn();
				const card = buildCard(undefined, [newId(), newId()]);
				const [, textElement] = card.elements;

				boardsClient.createBoard.mockResolvedValueOnce({ id: newId() });
				boardsClient.createBoardColumn.mockResolvedValueOnce(column);
				columnClient.createCard.mockResolvedValueOnce(card);

				return { token, session, job, planWithEditor, column, textElement };
			};

			it('should create the card with an empty collaborative text editor element', async () => {
				const { token, session, job, planWithEditor, column } = setup();

				await service.export(job, session, planWithEditor);

				expect(columnClient.createCard.mock.calls).toEqual([
					[
						token,
						column.id,
						{ requiredEmptyElements: [ContentElementType.COLLABORATIVE_TEXT_EDITOR, ContentElementType.RICH_TEXT] },
					],
				]);
			});

			it('should write no content into the collaborative text editor element', async () => {
				const { token, session, job, planWithEditor, textElement } = setup();

				await service.export(job, session, planWithEditor);

				expect(cardClient.updateCardElement.mock.calls).toEqual([[token, textElement.id, textParams(text1)]]);
			});
		});

		describe('when a card of the plan has a collaborative text editor with a text of the source', () => {
			const textUrl = 'https://files.example/p/pad/export/html';
			const sourceUrl = 'https://files.example/p/pad';
			const expectedNote: BoardImportNote = {
				type: BoardImportNoteType.ELEMENT_SIMPLIFIED,
				sectionTitle: 'Column',
				cardTitle: 'Card',
				elementType: IntermediateElementType.COLLABORATIVE_TEXT,
			};
			const linkContent = { url: sourceUrl, title: '', description: '', imageUrl: '', originalImageUrl: '' };
			const html = '<strong>Text</strong> of the source';
			const editorParams = {
				data: { type: ContentElementType.COLLABORATIVE_TEXT_EDITOR, content: { html } },
			};

			const buildPlan = () => {
				const editor: PlannedElement = {
					type: PlannedElementType.COLLABORATIVE_TEXT_EDITOR,
					source: { url: sourceUrl, textUrl },
				};
				const planWithEditor = boardPlanFactory.build({
					columns: [
						{
							title: 'Column',
							cards: [{ title: 'Card', elements: [editor, { type: PlannedElementType.TEXT, html: text1 }] }],
						},
					],
				});

				return planWithEditor;
			};

			const mockTransferText = (transferFailure?: BoardImportFileTransferFailure): void => {
				fileTransferService.transferText.mockImplementationOnce(async (_job, _textUrl, _session, write) => {
					if (transferFailure === undefined) {
						await write(html);
					}

					return transferFailure;
				});
			};

			const setup = (transferFailure: BoardImportFileTransferFailure | undefined) => {
				const { token, session } = setupSession();
				const job = boardImportJobFactory.build();
				const planWithEditor = buildPlan();
				const card = buildCard(undefined, [newId(), newId()]);
				const [editorElement, textElement] = card.elements;
				const linkElementId = newId();

				boardsClient.createBoard.mockResolvedValueOnce({ id: newId() });
				boardsClient.createBoardColumn.mockResolvedValueOnce(buildColumn());
				columnClient.createCard.mockResolvedValueOnce(card);
				mockTransferText(transferFailure);
				cardClient.getAllBoardCardsByIds.mockResolvedValueOnce({ data: [card] });
				cardClient.createCardElement.mockResolvedValueOnce(
					createMock<CardControllerCreateElement201Response>({ id: linkElementId })
				);

				return { token, session, job, planWithEditor, card, editorElement, textElement, linkElementId };
			};

			describe('when the text is transferred', () => {
				it('should load the text of the source', async () => {
					const { session, job, planWithEditor } = setup(undefined);

					await service.export(job, session, planWithEditor);

					expect(fileTransferService.transferText).toHaveBeenCalledWith(job, textUrl, session, expect.any(Function));
				});

				it('should set the text as the content of the editor and create no link', async () => {
					const { token, session, job, planWithEditor, editorElement, textElement } = setup(undefined);

					await service.export(job, session, planWithEditor);

					expect(cardClient.createCardElement).not.toHaveBeenCalled();
					expect(cardClient.updateCardElement.mock.calls).toEqual([
						[token, editorElement.id, editorParams],
						[token, textElement.id, textParams(text1)],
					]);
				});

				it('should store the written element without a note', async () => {
					const { session, job, planWithEditor } = setup(undefined);

					await service.export(job, session, planWithEditor);

					expect(repo.setWrittenElements.mock.calls).toEqual([[job.id, job.attempts, 0, 1, []]]);
				});
			});

			describe('when the text is not transferred', () => {
				it('should put a link to the text in the source before the editor', async () => {
					const { token, session, job, planWithEditor, card, linkElementId } = setup(
						BoardImportFileTransferFailure.REFUSED
					);

					await service.export(job, session, planWithEditor);

					expect(cardClient.createCardElement.mock.calls).toEqual([
						[token, card.id, { type: ContentElementType.LINK, toPosition: 0 }],
					]);
					expect(cardClient.updateCardElement).toHaveBeenCalledWith(token, linkElementId, {
						data: { type: ContentElementType.LINK, content: linkContent },
					});
				});

				it('should keep the editor and store a note that the element is simplified', async () => {
					const { session, job, planWithEditor } = setup(BoardImportFileTransferFailure.REFUSED);

					await service.export(job, session, planWithEditor);

					expect(cardClient.deleteCardElement).not.toHaveBeenCalled();
					expect(repo.setWrittenElements.mock.calls).toEqual([[job.id, job.attempts, 0, 1, [expectedNote]]]);
				});

				it('should log the failure without the address of the text', async () => {
					const { session, job, planWithEditor } = setup(BoardImportFileTransferFailure.REFUSED);

					await service.export(job, session, planWithEditor);

					expect(logger.warning).toHaveBeenCalledWith('Board import text not transferred', {
						jobId: job.id,
						transferFailure: BoardImportFileTransferFailure.REFUSED,
					});
				});
			});

			describe('when the card is open from an attempt before', () => {
				const setupOpenCard = (hasLinkFromBefore: boolean) => {
					const { token, session } = setupSession();
					const planWithEditor = buildPlan();
					const cardId = newId();
					const elementIds = [newId(), newId()];
					const job = boardImportJobFactory.build({
						boardId: newId(),
						checkpoints: [
							{ columnId: newId(), cardIds: [], notes: [], openCard: { cardId, elementIds, writtenElements: 0 } },
						],
					});
					const linkElement = createMock<CardResponse['elements'][number]>({
						id: newId(),
						type: ContentElementType.LINK,
						content: { url: '', title: '' },
					});
					const card = buildCard(undefined, elementIds);
					if (hasLinkFromBefore) {
						card.elements.splice(0, 0, linkElement);
					}

					boardsClient.getBoardSkeletonById.mockResolvedValueOnce(createMock<BoardResponse>());
					mockTransferText();
					cardClient.getAllBoardCardsByIds.mockResolvedValueOnce({ data: [card] });

					return { token, session, job, planWithEditor, elementIds, linkElement };
				};

				describe('when the attempt before created the link and did not store the note', () => {
					it('should write the link again and not transfer the text', async () => {
						const { token, session, job, planWithEditor, linkElement } = setupOpenCard(true);

						await service.export(job, session, planWithEditor);

						expect(fileTransferService.transferText).not.toHaveBeenCalled();
						expect(cardClient.createCardElement).not.toHaveBeenCalled();
						expect(cardClient.updateCardElement).toHaveBeenCalledWith(token, linkElement.id, {
							data: { type: ContentElementType.LINK, content: linkContent },
						});
					});

					it('should store the note', async () => {
						const { session, job, planWithEditor } = setupOpenCard(true);

						await service.export(job, session, planWithEditor);

						expect(repo.setWrittenElements.mock.calls).toEqual([[job.id, job.attempts, 0, 1, [expectedNote]]]);
					});
				});

				describe('when the element before the editor is not a link from an attempt before', () => {
					it('should set the text', async () => {
						const { token, session, job, planWithEditor, elementIds } = setupOpenCard(false);

						await service.export(job, session, planWithEditor);

						expect(cardClient.updateCardElement).toHaveBeenCalledWith(token, elementIds[0], editorParams);
					});
				});
			});
		});

		describe('when cards of the plan have a video conference', () => {
			const cardTitle = 'Card';
			const planWithVideoConference = boardPlanFactory.build({
				columns: [
					{
						title: 'Column',
						cards: [
							{
								title: cardTitle,
								elements: [
									{ type: PlannedElementType.VIDEO_CONFERENCE, title: cardTitle },
									{ type: PlannedElementType.TEXT, html: text1 },
								],
							},
							{ title: '', elements: [{ type: PlannedElementType.VIDEO_CONFERENCE, title: '' }] },
						],
					},
				],
			});

			const availableBoardProps = {
				features: [BoardFeature.VIDEOCONFERENCE],
				allowedOperations: { manageVideoConference: true },
			};

			const buildNotes = (type: BoardImportNoteType): BoardImportNote[] => {
				const elementType = PlannedElementType.VIDEO_CONFERENCE;
				const notes: BoardImportNote[] = [
					{ type, sectionTitle: 'Column', cardTitle, elementType },
					{ type, sectionTitle: 'Column', cardTitle: '', elementType },
				];

				return notes;
			};

			describe('when the board has the video conference and the user can manage it', () => {
				const setup = () => {
					const { token, session } = setupSession();
					const job = boardImportJobFactory.build();
					const boardId = newId();
					const board = createMock<BoardResponse>(availableBoardProps);
					const column = buildColumn();
					const card1 = buildCard(undefined, [newId(), newId()]);
					const card2 = buildCard(undefined, [newId()]);
					const [videoConferenceElement, textElement] = card1.elements;
					const videoConferenceParams = {
						data: { type: ContentElementType.VIDEO_CONFERENCE, content: { title: cardTitle } },
					};
					const [note1, note2] = buildNotes(BoardImportNoteType.ELEMENT_SIMPLIFIED);

					boardsClient.createBoard.mockResolvedValueOnce({ id: boardId });
					boardsClient.getBoardSkeletonById.mockResolvedValueOnce(board);
					boardsClient.createBoardColumn.mockResolvedValueOnce(column);
					columnClient.createCard.mockResolvedValueOnce(card1).mockResolvedValueOnce(card2);

					return {
						token,
						session,
						job,
						boardId,
						column,
						card1,
						card2,
						videoConferenceElement,
						textElement,
						videoConferenceParams,
						note1,
						note2,
					};
				};

				it('should read the board one time', async () => {
					const { token, session, job, boardId } = setup();

					await service.export(job, session, planWithVideoConference);

					expect(boardsClient.getBoardSkeletonById.mock.calls).toEqual([[token, boardId]]);
				});

				it('should create the cards with an empty video conference element', async () => {
					const { token, session, job, column } = setup();

					await service.export(job, session, planWithVideoConference);

					expect(columnClient.createCard.mock.calls).toEqual([
						[
							token,
							column.id,
							{ requiredEmptyElements: [ContentElementType.VIDEO_CONFERENCE, ContentElementType.RICH_TEXT] },
						],
						[token, column.id, { requiredEmptyElements: [ContentElementType.VIDEO_CONFERENCE] }],
					]);
				});

				it('should write only a title that is not empty into the video conference element', async () => {
					const { token, session, job, videoConferenceElement, textElement, videoConferenceParams } = setup();

					await service.export(job, session, planWithVideoConference);

					expect(cardClient.updateCardElement.mock.calls).toEqual([
						[token, videoConferenceElement.id, videoConferenceParams],
						[token, textElement.id, textParams(text1)],
					]);
				});

				it('should store a note about the simplified element with the open card of each card', async () => {
					const { session, job, card1, card2, note1, note2 } = setup();

					await service.export(job, session, planWithVideoConference);

					expect(repo.setOpenCard.mock.calls).toEqual([
						[
							job.id,
							job.attempts,
							0,
							{ cardId: card1.id, elementIds: card1.elements.map((element) => element.id), writtenElements: 0 },
							[note1],
						],
						[
							job.id,
							job.attempts,
							0,
							{ cardId: card2.id, elementIds: [card2.elements[0].id], writtenElements: 0 },
							[note2],
						],
					]);
				});
			});

			describe.each([
				['the board has no video conference', { ...availableBoardProps, features: [] }],
				[
					'the user must not manage the video conference',
					{ ...availableBoardProps, allowedOperations: { manageVideoConference: false } },
				],
				[
					'the board gives no allowed operations',
					{ features: availableBoardProps.features, allowedOperations: undefined },
				],
			])('when %s', (_description, boardProps) => {
				const setup = () => {
					const { token, session } = setupSession();
					const job = boardImportJobFactory.build();
					const column = buildColumn();
					const card1 = buildCard(undefined, [newId()]);
					const card2 = buildCard(undefined, []);
					const [note1, note2] = buildNotes(BoardImportNoteType.ELEMENT_LEFT_OUT);

					boardsClient.createBoard.mockResolvedValueOnce({ id: newId() });
					boardsClient.getBoardSkeletonById.mockResolvedValueOnce(createMock<BoardResponse>(boardProps));
					boardsClient.createBoardColumn.mockResolvedValueOnce(column);
					columnClient.createCard.mockResolvedValueOnce(card1).mockResolvedValueOnce(card2);

					return { token, session, job, column, card1, card2, note1, note2 };
				};

				it('should create the cards without a video conference element', async () => {
					const { token, session, job, column, card1 } = setup();

					await service.export(job, session, planWithVideoConference);

					expect(columnClient.createCard.mock.calls).toEqual([
						[token, column.id, { requiredEmptyElements: [ContentElementType.RICH_TEXT] }],
						[token, column.id, { requiredEmptyElements: [] }],
					]);
					expect(cardClient.updateCardElement.mock.calls).toEqual([[token, card1.elements[0].id, textParams(text1)]]);
				});

				it('should store the open card of each card with a note and without an ID for the element that is left out', async () => {
					const { session, job, card1, card2, note1, note2 } = setup();

					await service.export(job, session, planWithVideoConference);

					expect(repo.setOpenCard.mock.calls).toEqual([
						[
							job.id,
							job.attempts,
							0,
							{ cardId: card1.id, elementIds: [undefined, card1.elements[0].id], writtenElements: 0 },
							[note1],
						],
						[job.id, job.attempts, 0, { cardId: card2.id, elementIds: [undefined], writtenElements: 0 }, [note2]],
					]);
				});
			});

			describe('when the job has a board already', () => {
				const setup = () => {
					const { token, session } = setupSession();
					const boardId = newId();
					const job = boardImportJobFactory.build({
						boardId,
						checkpoints: [{ columnId: newId(), cardIds: [newId()], notes: [] }],
					});
					const board = createMock<BoardResponse>(availableBoardProps);
					const card = buildCard(undefined, [newId()]);

					boardsClient.getBoardSkeletonById.mockResolvedValueOnce(board);
					columnClient.createCard.mockResolvedValueOnce(card);

					return { token, session, job, boardId };
				};

				it('should use the board that it read for the check of the board', async () => {
					const { token, session, job, boardId } = setup();

					await service.export(job, session, planWithVideoConference);

					expect(boardsClient.getBoardSkeletonById.mock.calls).toEqual([[token, boardId]]);
					expect(columnClient.createCard).toHaveBeenCalledWith(token, expect.anything(), {
						requiredEmptyElements: [ContentElementType.VIDEO_CONFERENCE],
					});
				});
			});
		});

		describe('when the plan has no columns', () => {
			const setup = () => {
				const { session } = setupSession();
				const job = boardImportJobFactory.build();
				const emptyPlan = boardPlanFactory.build();

				boardsClient.createBoard.mockResolvedValueOnce({ id: newId() });

				return { session, job, emptyPlan };
			};

			it('should create only the board', async () => {
				const { session, job, emptyPlan } = setup();

				await service.export(job, session, emptyPlan);

				expect(boardsClient.createBoard).toHaveBeenCalledTimes(1);
				expect(boardsClient.createBoardColumn).not.toHaveBeenCalled();
			});
		});

		describe('when the job has checkpoints that end in a column', () => {
			const setup = () => {
				const { token, session } = setupSession();
				const boardId = newId();
				const firstColumnId = newId();
				const job = boardImportJobFactory.build({
					boardId,
					checkpoints: [{ columnId: firstColumnId, cardIds: [newId()], notes: [] }],
				});
				const card2 = buildCard(undefined, []);
				const secondColumn = buildColumn();
				const card3 = buildCard(undefined, [newId()]);

				boardsClient.getBoardSkeletonById.mockResolvedValueOnce(createMock<BoardResponse>());
				boardsClient.createBoardColumn.mockResolvedValueOnce(secondColumn);
				columnClient.createCard.mockResolvedValueOnce(card2).mockResolvedValueOnce(card3);

				return { token, session, job, boardId, firstColumnId, secondColumn, card2, card3 };
			};

			it('should check that the board of the job exists and create no other board', async () => {
				const { token, session, job, boardId } = setup();

				await service.export(job, session, plan);

				expect(boardsClient.getBoardSkeletonById).toHaveBeenCalledWith(token, boardId);
				expect(boardsClient.createBoard).not.toHaveBeenCalled();
				expect(repo.setBoardId).not.toHaveBeenCalled();
				expect(repo.resetBoard).not.toHaveBeenCalled();
			});

			it('should create only the columns and cards that have no checkpoint', async () => {
				const { token, session, job, boardId, firstColumnId, secondColumn } = setup();

				await service.export(job, session, plan);

				expect(boardsClient.createBoardColumn.mock.calls).toEqual([[token, boardId]]);
				expect(columnClient.createCard.mock.calls).toEqual([
					[token, firstColumnId, { requiredEmptyElements: [] }],
					[token, secondColumn.id, { requiredEmptyElements: [ContentElementType.RICH_TEXT] }],
				]);
			});

			it('should change no column and no card that has a checkpoint', async () => {
				const { token, session, job, secondColumn, card2, card3 } = setup();

				await service.export(job, session, plan);

				expect(columnClient.updateBoardColumnTitle.mock.calls).toEqual([
					[token, secondColumn.id, { title: secondPlannedColumn.title }],
				]);
				expect(cardClient.updateCardTitle.mock.calls).toEqual([
					[token, card2.id, { title: plannedCard2.title }],
					[token, card3.id, { title: plannedCard3.title }],
				]);
				expect(cardClient.updateCardElement.mock.calls).toEqual([[token, card3.elements[0].id, textParams(text3)]]);
				expect(cardClient.updateCardColor).not.toHaveBeenCalled();
			});

			it('should store a checkpoint for each new column and card', async () => {
				const { session, job, secondColumn, card2, card3 } = setup();

				await service.export(job, session, plan);

				expect(repo.closeOpenCard.mock.calls).toEqual([
					[job.id, job.attempts, 0, card2.id],
					[job.id, job.attempts, 1, card3.id],
				]);
				expect(repo.addColumnCheckpoint.mock.calls).toEqual([[job.id, job.attempts, secondColumn.id]]);
			});
		});

		describe('when the job has an open card with files', () => {
			const type = PlannedElementType.FILE;
			const writtenFile: PlannedFileElement = { type, url: 'https://files.example/1', name: 'written.pdf' };
			const interruptedFile: PlannedFileElement = { type, url: 'https://files.example/2', name: 'interrupted.pdf' };
			const nextFile: PlannedFileElement = { type, url: 'https://files.example/3', name: 'next.pdf' };
			const planWithFiles = boardPlanFactory.build({
				columns: [
					{
						title: 'Column',
						cards: [
							{ title: 'Card 1', color: PlannedCardColor.CYAN, elements: [writtenFile, interruptedFile, nextFile] },
							{ title: 'Card 2', elements: [] },
						],
					},
				],
			});

			const setup = () => {
				const { token, session } = setupSession();
				const columnId = newId();
				const cardId = newId();
				const elementIds = [newId(), newId(), newId()];
				const job = boardImportJobFactory.build({
					boardId: newId(),
					checkpoints: [{ columnId, cardIds: [], notes: [], openCard: { cardId, elementIds, writtenElements: 1 } }],
				});
				const card2 = buildCard(undefined, []);

				boardsClient.getBoardSkeletonById.mockResolvedValueOnce(createMock<BoardResponse>());
				columnClient.createCard.mockResolvedValueOnce(card2);
				fileTransferService.transferIfMissing.mockResolvedValueOnce({}).mockResolvedValueOnce({});
				const openCard = buildCard(undefined, elementIds);
				cardClient.getAllBoardCardsByIds
					.mockResolvedValueOnce({ data: [openCard] })
					.mockResolvedValueOnce({ data: [openCard] });

				const openPlannedCard = planWithFiles.columns[0].cards[0];

				return { token, session, job, columnId, cardId, elementIds, card2, openPlannedCard };
			};

			it('should not create the open card again', async () => {
				const { token, session, job, columnId } = setup();

				await service.export(job, session, planWithFiles);

				expect(columnClient.createCard.mock.calls).toEqual([[token, columnId, { requiredEmptyElements: [] }]]);
				expect(repo.setOpenCard).toHaveBeenCalledTimes(1);
			});

			it('should set the title and the colour of the open card', async () => {
				const { token, session, job, cardId, openPlannedCard } = setup();

				await service.export(job, session, planWithFiles);

				expect(cardClient.updateCardTitle).toHaveBeenCalledWith(token, cardId, { title: openPlannedCard.title });
				expect(cardClient.updateCardColor).toHaveBeenCalledWith(token, cardId, { backgroundColor: Colors.CYAN });
			});

			it('should transfer only the files that the elements after the written ones do not have', async () => {
				const { session, job, elementIds } = setup();

				await service.export(job, session, planWithFiles);

				expect(fileTransferService.transferIfMissing.mock.calls).toEqual([
					[job, elementIds[1], interruptedFile, session],
					[job, elementIds[2], nextFile, session],
				]);
				expect(fileTransferService.transfer).not.toHaveBeenCalled();
			});

			it('should set the captions only of the elements that are not written', async () => {
				const { token, session, job, elementIds } = setup();

				await service.export(job, session, planWithFiles);

				expect(cardClient.updateCardElement.mock.calls).toEqual([
					[token, elementIds[1], captionParams(interruptedFile)],
					[token, elementIds[2], captionParams(nextFile)],
				]);
			});

			it('should delete no element', async () => {
				const { session, job } = setup();

				await service.export(job, session, planWithFiles);

				expect(cardClient.deleteCardElement).not.toHaveBeenCalled();
			});

			it('should store the written elements and the checkpoints of the open card and the next card', async () => {
				const { session, job, cardId, card2 } = setup();

				await service.export(job, session, planWithFiles);

				expect(repo.setWrittenElements.mock.calls).toEqual([
					[job.id, job.attempts, 0, 2, []],
					[job.id, job.attempts, 0, 3, []],
				]);
				expect(repo.closeOpenCard.mock.calls).toEqual([
					[job.id, job.attempts, 0, cardId],
					[job.id, job.attempts, 0, card2.id],
				]);
			});
		});

		describe('when a file of an open card is not transferred', () => {
			const type = PlannedElementType.FILE;
			const plannedLink: PlannedElement = { type: PlannedElementType.LINK, url: 'https://files.example/1' };
			const file: PlannedFileElement = { type, url: 'https://files.example/1', name: 'large.mp4' };
			const planWithFile = boardPlanFactory.build({
				columns: [{ title: 'Column', cards: [{ title: 'Card', elements: [plannedLink, file] }] }],
			});

			const buildLinkElement = (url: string): CardResponse['elements'][number] => {
				const element = createMock<CardResponse['elements'][number]>({
					id: newId(),
					type: ContentElementType.LINK,
					content: { url, title: '' },
				});

				return element;
			};

			const setup = (linkUrl: string, isPlannedLink: boolean) => {
				const { token, session } = setupSession();
				const cardId = newId();
				const linkElement = buildLinkElement(linkUrl);
				const fileElementId = newId();
				const elementIds = [isPlannedLink ? linkElement.id : newId(), fileElementId];
				const job = boardImportJobFactory.build({
					boardId: newId(),
					checkpoints: [
						{ columnId: newId(), cardIds: [], notes: [], openCard: { cardId, elementIds, writtenElements: 1 } },
					],
				});
				const card = buildCard(undefined, [fileElementId]);
				card.elements.unshift(linkElement);
				const newLinkElementId = newId();

				boardsClient.getBoardSkeletonById.mockResolvedValueOnce(createMock<BoardResponse>());
				fileTransferService.transferIfMissing.mockResolvedValueOnce({
					failure: BoardImportFileTransferFailure.TOO_LARGE,
				});
				cardClient.getAllBoardCardsByIds
					.mockResolvedValueOnce({ data: [card] })
					.mockResolvedValueOnce({ data: [card] });
				cardClient.createCardElement.mockResolvedValueOnce(
					createMock<CardControllerCreateElement201Response>({ id: newLinkElementId })
				);

				return { token, session, job, cardId, linkElement, newLinkElementId };
			};

			describe('when an attempt before created its link and did not store the note', () => {
				it.each(['', file.url])('should write the link with the address %j again', async (linkUrl) => {
					const { token, session, job, linkElement } = setup(linkUrl, false);

					await service.export(job, session, planWithFile);

					expect(cardClient.createCardElement).not.toHaveBeenCalled();
					expect(cardClient.updateCardElement).toHaveBeenCalledWith(token, linkElement.id, {
						data: expect.objectContaining({ content: expect.objectContaining({ url: file.url }) }),
					});
				});
			});

			describe('when the link before the file element is a link of the plan', () => {
				it('should create a new link element', async () => {
					const { token, session, job, cardId, newLinkElementId } = setup(file.url, true);

					await service.export(job, session, planWithFile);

					expect(cardClient.createCardElement.mock.calls).toEqual([
						[token, cardId, { type: ContentElementType.LINK, toPosition: 1 }],
					]);
					expect(cardClient.updateCardElement).toHaveBeenCalledWith(token, newLinkElementId, expect.anything());
				});
			});

			describe('when the link before the file element has another address', () => {
				it('should create a new link element', async () => {
					const { token, session, job, cardId } = setup('https://other.example', false);

					await service.export(job, session, planWithFile);

					expect(cardClient.createCardElement.mock.calls).toEqual([
						[token, cardId, { type: ContentElementType.LINK, toPosition: 1 }],
					]);
				});
			});
		});

		describe('when an attempt before created a link for a file of an open card', () => {
			const file: PlannedFileElement = { type: PlannedElementType.FILE, url: 'https://files.example/1', name: 'a.pdf' };
			const planWithFile = boardPlanFactory.build({
				columns: [{ title: 'Column', cards: [{ title: 'Card', elements: [file] }] }],
			});

			const setup = (transferFailure: BoardImportFileTransferFailure | undefined) => {
				const { token, session } = setupSession();
				const cardId = newId();
				const fileElementId = newId();
				const job = boardImportJobFactory.build({
					boardId: newId(),
					checkpoints: [
						{
							columnId: newId(),
							cardIds: [],
							notes: [],
							openCard: { cardId, elementIds: [fileElementId], writtenElements: 0 },
						},
					],
				});
				const linkElement = createMock<CardResponse['elements'][number]>({
					id: newId(),
					type: ContentElementType.LINK,
					content: { url: '', title: '' },
				});
				const card = buildCard(undefined, [fileElementId]);
				card.elements.unshift(linkElement);

				boardsClient.getBoardSkeletonById.mockResolvedValueOnce(createMock<BoardResponse>());
				fileTransferService.transferIfMissing.mockResolvedValueOnce({ failure: transferFailure });
				cardClient.getAllBoardCardsByIds.mockResolvedValueOnce({ data: [card] });

				return { token, session, job, linkElement, fileElementId };
			};

			describe('when this attempt transfers the file', () => {
				it('should delete the link before it stores the written element', async () => {
					const { token, session, job, linkElement } = setup(undefined);

					await service.export(job, session, planWithFile);

					expect(cardClient.deleteCardElement.mock.calls).toEqual([[token, linkElement.id]]);
					expect(cardClient.deleteCardElement.mock.invocationCallOrder[0]).toBeLessThan(
						repo.setWrittenElements.mock.invocationCallOrder[0]
					);
				});
			});

			describe('when the source does not give the file', () => {
				it('should delete the link and the file element and create no link', async () => {
					const { token, session, job, linkElement, fileElementId } = setup(
						BoardImportFileTransferFailure.NOT_AVAILABLE
					);

					await service.export(job, session, planWithFile);

					expect(cardClient.deleteCardElement.mock.calls).toEqual([
						[token, linkElement.id],
						[token, fileElementId],
					]);
					expect(cardClient.createCardElement).not.toHaveBeenCalled();
				});
			});
		});

		describe('when the job has an open card with all elements written', () => {
			const setup = () => {
				const { session } = setupSession();
				const cardId = newId();
				const job = boardImportJobFactory.build({
					boardId: newId(),
					checkpoints: [
						{ columnId: newId(), cardIds: [newId(), newId()], notes: [] },
						{
							columnId: newId(),
							cardIds: [],
							notes: [],
							openCard: { cardId, elementIds: [newId()], writtenElements: 1 },
						},
					],
				});

				boardsClient.getBoardSkeletonById.mockResolvedValueOnce(createMock<BoardResponse>());

				return { session, job, cardId };
			};

			it('should write no element and store the checkpoint of the card', async () => {
				const { session, job, cardId } = setup();

				await service.export(job, session, plan);

				expect(columnClient.createCard).not.toHaveBeenCalled();
				expect(cardClient.updateCardElement).not.toHaveBeenCalled();
				expect(repo.setWrittenElements).not.toHaveBeenCalled();
				expect(repo.closeOpenCard.mock.calls).toEqual([[job.id, job.attempts, 1, cardId]]);
			});
		});

		describe('when the job has checkpoints that end after a column', () => {
			const setup = () => {
				const { token, session } = setupSession();
				const boardId = newId();
				const job = boardImportJobFactory.build({
					boardId,
					checkpoints: [{ columnId: newId(), cardIds: [newId(), newId()], notes: [] }],
				});
				const secondColumn = buildColumn();
				const card3 = buildCard(undefined, [newId()]);

				boardsClient.getBoardSkeletonById.mockResolvedValueOnce(createMock<BoardResponse>());
				boardsClient.createBoardColumn.mockResolvedValueOnce(secondColumn);
				columnClient.createCard.mockResolvedValueOnce(card3);

				return { token, session, job, boardId, secondColumn };
			};

			it('should create only the next column with its cards', async () => {
				const { token, session, job, boardId, secondColumn } = setup();

				await service.export(job, session, plan);

				expect(boardsClient.createBoardColumn.mock.calls).toEqual([[token, boardId]]);
				expect(columnClient.createCard.mock.calls).toEqual([
					[token, secondColumn.id, { requiredEmptyElements: [ContentElementType.RICH_TEXT] }],
				]);
			});
		});

		describe('when the job has a checkpoint for each column and card of the plan', () => {
			const setup = () => {
				const { session } = setupSession();
				const job = boardImportJobFactory.build({
					boardId: newId(),
					checkpoints: [
						{ columnId: newId(), cardIds: [newId(), newId()], notes: [] },
						{ columnId: newId(), cardIds: [newId()], notes: [] },
					],
				});

				boardsClient.getBoardSkeletonById.mockResolvedValueOnce(createMock<BoardResponse>());

				return { session, job };
			};

			it('should create and change nothing', async () => {
				const { session, job } = setup();

				await service.export(job, session, plan);

				expect(boardsClient.createBoard).not.toHaveBeenCalled();
				expect(boardsClient.createBoardColumn).not.toHaveBeenCalled();
				expect(columnClient.createCard).not.toHaveBeenCalled();
				expect(columnClient.updateBoardColumnTitle).not.toHaveBeenCalled();
				expect(cardClient.updateCardTitle).not.toHaveBeenCalled();
				expect(cardClient.updateCardElement).not.toHaveBeenCalled();
				expect(repo.addColumnCheckpoint).not.toHaveBeenCalled();
				expect(repo.closeOpenCard).not.toHaveBeenCalled();
			});
		});

		describe('when the board of the job does not exist anymore', () => {
			const setup = () => {
				const { session } = setupSession();
				const job = boardImportJobFactory.build({
					boardId: newId(),
					checkpoints: [{ columnId: newId(), cardIds: [newId(), newId()], notes: [] }],
				});
				const boardId = newId();
				const error = axiosErrorFactory.build({
					response: axiosResponseFactory.build({ status: HttpStatus.NOT_FOUND }),
				});

				boardsClient.getBoardSkeletonById.mockRejectedValueOnce(error);
				boardsClient.createBoard.mockResolvedValueOnce({ id: boardId });
				boardsClient.createBoardColumn.mockResolvedValueOnce(buildColumn()).mockResolvedValueOnce(buildColumn());
				columnClient.createCard
					.mockResolvedValueOnce(buildCard(undefined, [newId(), newId()]))
					.mockResolvedValueOnce(buildCard(undefined, []))
					.mockResolvedValueOnce(buildCard(undefined, [newId()]));

				return { session, job, boardId };
			};

			it('should remove the board and its checkpoints from the job and create a new board', async () => {
				const { session, job, boardId } = setup();

				await service.export(job, session, plan);

				expect(repo.resetBoard).toHaveBeenCalledWith(job.id, job.attempts);
				expect(repo.setBoardId).toHaveBeenCalledWith(job.id, job.attempts, boardId);
				expect(repo.resetBoard.mock.invocationCallOrder[0]).toBeLessThan(
					boardsClient.createBoard.mock.invocationCallOrder[0]
				);
			});

			it('should create all columns and cards of the plan in the new board', async () => {
				const { session, job } = setup();

				await service.export(job, session, plan);

				expect(boardsClient.createBoardColumn).toHaveBeenCalledTimes(2);
				expect(columnClient.createCard).toHaveBeenCalledTimes(3);
			});
		});

		describe('when the board of the job cannot be read for another reason', () => {
			const setup = () => {
				const { session } = setupSession();
				const job = boardImportJobFactory.build({ boardId: newId() });
				const error = axiosErrorFactory.build({
					response: axiosResponseFactory.build({ status: HttpStatus.SERVICE_UNAVAILABLE }),
				});

				boardsClient.getBoardSkeletonById.mockRejectedValueOnce(error);

				return { session, job, error };
			};

			it('should pass the error and keep the board of the job', async () => {
				const { session, job, error } = setup();

				await expect(service.export(job, session, plan)).rejects.toBe(error);

				expect(repo.resetBoard).not.toHaveBeenCalled();
				expect(boardsClient.createBoard).not.toHaveBeenCalled();
			});
		});

		describe('when a request fails', () => {
			const setup = () => {
				const { session } = setupSession();
				const job = boardImportJobFactory.build();
				const error = new Error('request failed');

				boardsClient.createBoard.mockResolvedValueOnce({ id: newId() });
				boardsClient.createBoardColumn.mockResolvedValueOnce(buildColumn());
				columnClient.updateBoardColumnTitle.mockRejectedValueOnce(error);

				return { session, job, error };
			};

			it('should pass the error and create no cards', async () => {
				const { session, job, error } = setup();

				await expect(service.export(job, session, plan)).rejects.toBe(error);

				expect(columnClient.createCard).not.toHaveBeenCalled();
			});

			it('should store no checkpoint for the step that failed', async () => {
				const { session, job } = setup();

				await service.export(job, session, plan).catch(() => undefined);

				expect(repo.addColumnCheckpoint).not.toHaveBeenCalled();
			});
		});

		describe('when a request for a card fails after the card is created', () => {
			const setup = () => {
				const { session } = setupSession();
				const job = boardImportJobFactory.build();
				const error = new Error('request failed');

				boardsClient.createBoard.mockResolvedValueOnce({ id: newId() });
				boardsClient.createBoardColumn.mockResolvedValueOnce(buildColumn());
				columnClient.createCard.mockResolvedValueOnce(buildCard(undefined, [newId(), newId()]));
				cardClient.updateCardElement.mockRejectedValueOnce(error);

				return { session, job, error };
			};

			it('should pass the error and store no checkpoint for the card', async () => {
				const { session, job, error } = setup();

				await expect(service.export(job, session, plan)).rejects.toBe(error);

				expect(repo.addColumnCheckpoint).toHaveBeenCalledTimes(1);
				expect(repo.closeOpenCard).not.toHaveBeenCalled();
			});
		});
	});
});
