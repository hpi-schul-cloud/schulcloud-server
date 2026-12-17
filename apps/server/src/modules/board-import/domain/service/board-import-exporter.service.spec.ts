import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { ObjectId } from '@mikro-orm/mongodb';
import {
	BoardFeature,
	BoardsClientAdapter,
	CardClientAdapter,
	type CardResponse,
	Colors,
	ColumnClientAdapter,
	ContentElementType,
} from '@infra/common-cartridge-clients';
import { Logger } from '@infra/logger';
import { HttpStatus } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { InputFormat } from '@shared/domain/types';
import { axiosErrorFactory } from '@testing/factory/axios-error.factory';
import { axiosResponseFactory } from '@testing/factory/axios-response.factory';
import { boardImportJobFactory, boardPlanFactory } from '../../testing';
import { FakeBoardApi, type FakeElement } from '../../testing/fake-board-api';
import { type BoardImportJob } from '../do';
import { BOARD_IMPORT_JOB_REPO, type BoardImportJobRepo } from '../interface';
import {
	type BoardImportCheckpoint,
	BoardImportFileTransferFailure,
	type BoardImportNote,
	BoardImportNoteType,
	type BoardImportOpenCard,
	BoardImportTargetType,
	type BoardPlan,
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

	const newId = (): string => new ObjectId().toHexString();

	// The board API and the job repo keep their data in the fake. Each file is transferred and the H5P service
	// imports no file, if a test does not set another result.
	const setupExport = (job: BoardImportJob = boardImportJobFactory.build()) => {
		const token = 'token';
		const session = createMock<BoardImportUserSession>();
		session.call.mockImplementation((request) => request(token));
		const api = new FakeBoardApi(job, token);
		api.install({ boardsClient, columnClient, cardClient, repo });
		fileTransferService.transfer.mockResolvedValue({});
		fileTransferService.transferIfMissing.mockResolvedValue({});
		h5pImportService.canImport.mockReturnValue(false);

		return { token, session, job, api };
	};

	const buildOpenCard = (elementCount: number, writtenElements: number) => {
		const elementIds = Array.from({ length: elementCount }, () => newId());
		const openCard = { cardId: newId(), elementIds, writtenElements };

		return openCard;
	};

	const buildJobWithOpenCard = (elementCount: number, writtenElements: number) => {
		const openCard = buildOpenCard(elementCount, writtenElements);
		const job = boardImportJobFactory.build({
			boardId: newId(),
			checkpoints: [{ columnId: newId(), cardIds: [], notes: [], openCard }],
		});

		return { job, openCard };
	};

	const buildPlanWithCard = (elements: PlannedElement[], title = 'Card'): BoardPlan => {
		const plan = boardPlanFactory.build({ columns: [{ title: 'Column', cards: [{ title, elements }] }] });

		return plan;
	};

	const buildNote = (type: BoardImportNoteType, elementType: string, elementKind?: string): BoardImportNote => {
		const note: BoardImportNote = { type, sectionTitle: 'Column', cardTitle: 'Card', elementType };
		if (elementKind !== undefined) {
			note.elementKind = elementKind;
		}

		return note;
	};

	const buildLinkElement = (url: string): FakeElement => {
		const element: FakeElement = { id: newId(), type: ContentElementType.LINK, content: { url, title: '' } };

		return element;
	};

	// The tree of a board with the column and the cards of buildPlanWithCard.
	const toTree = (cards: { title?: string; elements: unknown[] }[]): unknown[] => [
		expect.objectContaining({ columns: [{ title: 'Column', cards }] }),
	];

	const toCardTree = (elements: unknown[]): unknown[] => toTree([{ title: 'Card', elements }]);

	const toContents = (elements: FakeElement[]) =>
		elements.map(({ type, content }) => {
			return { type, content };
		});

	const textElement = (html: string) => {
		return {
			type: ContentElementType.RICH_TEXT,
			content: { text: html, inputFormat: InputFormat.RICH_TEXT_CK5 },
		};
	};

	const fileElement = (caption?: string, alternativeText = '') => {
		return {
			type: ContentElementType.FILE,
			content: caption === undefined ? undefined : { caption, alternativeText },
		};
	};

	const linkElement = (url: string, title = '', description = '') => {
		return {
			type: ContentElementType.LINK,
			content: { url, title, description, imageUrl: '', originalImageUrl: '' },
		};
	};

	const text1 = '<p>Text 1</p>';
	const text2 = '<p>Text 2</p>';
	const text3 = '<p>Text 3</p>';
	const plannedText: PlannedElement = { type: PlannedElementType.TEXT, html: text1 };
	const fileUrl = 'https://files.example/1';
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
	const treeOfPlan = {
		columns: [
			{
				title: 'First',
				cards: [
					{ title: 'Card 1', backgroundColor: Colors.CYAN, elements: [textElement(text1), textElement(text2)] },
					{ title: 'Card 2', elements: [] },
				],
			},
			{ title: 'Second', cards: [{ title: 'Card 3', elements: [textElement(text3)] }] },
		],
	};

	const stepsOfColumn = ['createBoardColumn', 'updateBoardColumnTitle', 'addColumnCheckpoint'];
	const stepsOfCard1 = [
		'createCard',
		'setOpenCard',
		'updateCardTitle',
		'updateCardColor',
		'updateCardElement',
		'updateCardElement',
		'closeOpenCard',
	];
	const stepsOfCard2 = ['createCard', 'setOpenCard', 'updateCardTitle', 'closeOpenCard'];
	const stepsOfCard3 = ['createCard', 'setOpenCard', 'updateCardTitle', 'updateCardElement', 'closeOpenCard'];
	const stepsOfSecondColumn = [...stepsOfColumn, ...stepsOfCard3];
	const stepsOfPlan = [
		'createBoard',
		'setBoardId',
		...stepsOfColumn,
		...stepsOfCard1,
		...stepsOfCard2,
		...stepsOfSecondColumn,
	];
	// The steps of a plan with one column and one card, until the title of the card is set.
	const stepsToNewCard = [
		'createBoard',
		'setBoardId',
		...stepsOfColumn,
		'createCard',
		'setOpenCard',
		'updateCardTitle',
	];

	describe('export', () => {
		describe('when the job has no board', () => {
			const setup = () => {
				const target = { type: BoardImportTargetType.COURSE, id: newId() };
				const job = boardImportJobFactory.build({ target });
				const boardParams = { title: plan.title, parentId: target.id, parentType: target.type, layout: 'columns' };
				const expectedTree = [{ ...boardParams, ...treeOfPlan }];

				return { ...setupExport(job), boardParams, expectedTree };
			};

			it('should create the board in the target of the job, with the columns, cards and texts of the plan', async () => {
				const { token, session, job, api, boardParams, expectedTree } = setup();

				await service.export(job, session, plan);

				expect(boardsClient.createBoard).toHaveBeenCalledWith(token, boardParams);
				expect(api.tree()).toEqual(expectedTree);
			});

			it('should store the board and one checkpoint for each column, with all cards closed', async () => {
				const { session, job, api } = setup();

				await service.export(job, session, plan);

				const [board] = api.boards;
				const expectedCheckpoints = board.columns.map((column): BoardImportCheckpoint => {
					return { columnId: column.id, cardIds: column.cards.map((card) => card.id), notes: [] };
				});
				expect(api.boardId).toEqual(board.id);
				expect(api.checkpoints).toEqual(expectedCheckpoints);
			});

			it('should store each card as the open card before its content, and its checkpoint after its content', async () => {
				const { session, job, api } = setup();

				await service.export(job, session, plan);

				const [card1] = api.cards;
				const openCard1 = {
					cardId: card1.id,
					elementIds: card1.elements.map((element) => element.id),
					writtenElements: 0,
				};
				expect(api.journal).toEqual(stepsOfPlan);
				expect(repo.setOpenCard).toHaveBeenNthCalledWith(1, job.id, job.attempts, 0, openCard1, []);
			});

			it('should not read the board', async () => {
				const { session, job } = setup();

				await service.export(job, session, plan);

				expect(boardsClient.getBoardSkeletonById).not.toHaveBeenCalled();
			});
		});

		describe('when a column and a card of the plan have no title', () => {
			const setup = () => {
				const planWithoutTitles = boardPlanFactory.build({
					columns: [{ title: '', cards: [{ title: '', elements: [plannedText] }] }],
				});

				return { ...setupExport(), planWithoutTitles };
			};

			it('should set no title', async () => {
				const { session, job, planWithoutTitles } = setup();

				await service.export(job, session, planWithoutTitles);

				expect(columnClient.updateBoardColumnTitle).not.toHaveBeenCalled();
				expect(cardClient.updateCardTitle).not.toHaveBeenCalled();
			});
		});

		describe.each([
			{ case: 'the layout of a single-column board', layout: PlannedBoardLayout.LIST, expectedLayout: 'list' },
			{ case: 'no layout', layout: undefined, expectedLayout: 'columns' },
		])('when the plan has $case', ({ layout, expectedLayout }) => {
			const setup = () => {
				const planWithLayout = boardPlanFactory.build({ layout, columns: [{ title: 'Section', cards: [] }] });

				return { ...setupExport(), planWithLayout };
			};

			it(`should create a board with the layout "${expectedLayout}"`, async () => {
				const { session, job, api, planWithLayout } = setup();

				await service.export(job, session, planWithLayout);

				expect(api.tree()).toEqual([expect.objectContaining({ layout: expectedLayout })]);
			});
		});

		describe('when the plan has no columns', () => {
			it('should create only the board', async () => {
				const { session, job, api } = setupExport();
				const emptyPlan = boardPlanFactory.build();

				await service.export(job, session, emptyPlan);

				expect(api.journal).toEqual(['createBoard', 'setBoardId']);
			});
		});

		describe('when the colour of a card cannot be set', () => {
			const setup = (error: unknown) => {
				const result = setupExport();
				const planWithColor = boardPlanFactory.build({
					columns: [{ title: 'Column', cards: [{ title: 'Card', color: PlannedCardColor.PINK, elements: [] }] }],
				});
				cardClient.updateCardColor.mockRejectedValueOnce(error);

				return { ...result, planWithColor };
			};

			describe('when the API rejects the request', () => {
				it('should store the checkpoint of the card without its colour and log a warning with the status', async () => {
					const error = axiosErrorFactory.build({
						response: axiosResponseFactory.build({ status: HttpStatus.BAD_REQUEST }),
					});
					const { session, job, api, planWithColor } = setup(error);

					await service.export(job, session, planWithColor);

					expect(api.tree()).toEqual(toCardTree([]));
					expect(api.checkpoints[0].cardIds).toHaveLength(1);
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
				['the request fails with another error', new Error('request failed')],
			])('when %s', (_, error) => {
				it('should pass the error and store no checkpoint for the card', async () => {
					const { session, job, api, planWithColor } = setup(error);

					await expect(service.export(job, session, planWithColor)).rejects.toBe(error);

					expect(api.checkpoints[0].cardIds).toEqual([]);
				});
			});
		});

		describe('when a new card has not all its elements', () => {
			const setup = () => {
				const result = setupExport();
				result.api.maxElementsOfNewCard = 1;

				return result;
			};

			it('should create the element that the card does not have and write the text into it', async () => {
				const { session, job, api } = setup();

				await service.export(job, session, plan);

				expect(cardClient.createCardElement).toHaveBeenCalledTimes(1);
				expect(api.tree()).toEqual([expect.objectContaining(treeOfPlan)]);
			});
		});

		describe('when a card of the plan has a link', () => {
			const setup = () => {
				const result = setupExport();
				const linkUrl = 'https://example.com/page';
				const planWithLink = buildPlanWithCard([plannedText, { type: PlannedElementType.LINK, url: linkUrl }]);
				const expectedLink = linkElement(linkUrl, 'Page', 'Description');
				linkPreviewService.buildLinkContent.mockResolvedValueOnce(expectedLink.content);

				return { ...result, linkUrl, planWithLink, expectedLink };
			};

			it('should write the text and the content of the link into the elements at their positions', async () => {
				const { session, job, api, linkUrl, planWithLink, expectedLink } = setup();

				await service.export(job, session, planWithLink);

				const linkElementId = api.cards[0].elements[1].id;
				expect(linkPreviewService.buildLinkContent.mock.calls).toEqual([[linkElementId, linkUrl, session]]);
				expect(api.tree()).toEqual(toCardTree([textElement(text1), expectedLink]));
			});

			it('should store the number of written elements after the link is written', async () => {
				const { session, job, api, planWithLink } = setup();

				await service.export(job, session, planWithLink);

				expect(repo.setWrittenElements.mock.calls).toEqual([[job.id, job.attempts, 0, 2, []]]);
				expect(api.journal).toEqual([
					...stepsToNewCard,
					'updateCardElement',
					'updateCardElement',
					'setWrittenElements',
					'closeOpenCard',
				]);
			});
		});

		describe('when the content of an element cannot be loaded', () => {
			const setup = (element: PlannedElement) => {
				const result = setupExport();
				const planWithElement = buildPlanWithCard([element]);
				const error = new Error('request failed');

				return { ...result, planWithElement, error };
			};

			it('should pass the error of a file transfer, set no caption and store no checkpoint for the card', async () => {
				const { session, job, api, planWithElement, error } = setup({
					type: PlannedElementType.FILE,
					url: fileUrl,
					name: 'photo.jpg',
				});
				fileTransferService.transfer.mockRejectedValueOnce(error);

				await expect(service.export(job, session, planWithElement)).rejects.toBe(error);

				expect(api.tree()).toEqual(toCardTree([fileElement()]));
				expect(api.checkpoints[0].cardIds).toEqual([]);
			});

			it('should pass the error of a link preview and store no checkpoint for the card', async () => {
				const { session, job, api, planWithElement, error } = setup({ type: PlannedElementType.LINK, url: fileUrl });
				linkPreviewService.buildLinkContent.mockRejectedValueOnce(error);

				await expect(service.export(job, session, planWithElement)).rejects.toBe(error);

				expect(api.checkpoints[0].cardIds).toEqual([]);
			});
		});

		describe('when a card of the plan has files', () => {
			const setup = () => {
				const result = setupExport();
				const type = PlannedElementType.FILE;
				const caption = 'A photo';
				const alternativeText = 'A bat';
				const files: PlannedFileElement[] = [
					{ type, url: fileUrl, name: 'photo.jpg', caption, alternativeText },
					{ type, url: fileUrl, name: '', alternativeText },
					{ type, url: fileUrl, name: 'named.jpg', mimeType: 'image/jpeg' },
					{ type, url: fileUrl, name: '' },
				];
				const planWithFiles = buildPlanWithCard(files);
				const expectedElements = [
					fileElement(caption, alternativeText),
					fileElement('', alternativeText),
					fileElement(files[2].name),
					fileElement(),
				];

				return { ...result, files, planWithFiles, expectedElements };
			};

			it('should transfer each file to its element', async () => {
				const { session, job, api, files, planWithFiles } = setup();

				await service.export(job, session, planWithFiles);

				const { elements } = api.cards[0];
				const expectedTransfers = files.map((file, index) => [job, elements[index].id, file, session]);
				expect(fileTransferService.transfer.mock.calls).toEqual(expectedTransfers);
			});

			it('should set the caption of the plan or else a file name that is not empty, and the alternative text', async () => {
				const { session, job, api, planWithFiles, expectedElements } = setup();

				await service.export(job, session, planWithFiles);

				expect(api.tree()).toEqual(toCardTree(expectedElements));
				expect(api.checkpoints[0].notes).toEqual([]);
			});
		});

		describe('when a file is not transferred', () => {
			const setup = (fileProps: Partial<PlannedFileElement> = {}) => {
				const result = setupExport();
				const type = PlannedElementType.FILE;
				const missingFile: PlannedFileElement = { type, url: fileUrl, name: 'large.mp4', ...fileProps };
				const storedFile: PlannedFileElement = { type, url: 'https://files.example/2', name: 'photo.jpg' };
				const planWithFiles = buildPlanWithCard([plannedText, missingFile, storedFile]);
				const transferFailure = BoardImportFileTransferFailure.TOO_LARGE;
				const expectedNote = buildNote(BoardImportNoteType.FILE_REPLACED_BY_LINK, PlannedElementType.FILE);
				fileTransferService.transfer.mockResolvedValueOnce({ failure: transferFailure });

				return { ...result, missingFile, storedFile, planWithFiles, transferFailure, expectedNote };
			};

			it('should put a link to the file at the place of the file element, without a preview', async () => {
				const { session, job, api, missingFile, storedFile, planWithFiles } = setup();

				await service.export(job, session, planWithFiles);

				const expectedElements = [
					textElement(text1),
					linkElement(missingFile.url, missingFile.name),
					fileElement(storedFile.name),
				];
				expect(api.tree()).toEqual(toCardTree(expectedElements));
				expect(linkPreviewService.buildLinkContent).not.toHaveBeenCalled();
			});

			it.each([
				{ case: 'the caption of a file with a caption', fileProps: { caption: 'A video' }, expectedTitle: 'A video' },
				{ case: 'an empty title for a file without a name', fileProps: { name: '' }, expectedTitle: '' },
			])('should set $case as the title of the link', async ({ fileProps, expectedTitle }) => {
				const { session, job, api, missingFile, planWithFiles } = setup(fileProps);

				await service.export(job, session, planWithFiles);

				expect(api.cards[0].elements[1]).toEqual(expect.objectContaining(linkElement(missingFile.url, expectedTitle)));
			});

			it('should store the note after the link is written and before the file element is deleted', async () => {
				const { session, job, api, planWithFiles, expectedNote } = setup();

				await service.export(job, session, planWithFiles);

				expect(api.checkpoints[0].notes).toEqual([expectedNote]);
				expect(repo.setWrittenElements.mock.calls).toEqual([
					[job.id, job.attempts, 0, 2, [expectedNote]],
					[job.id, job.attempts, 0, 3, []],
				]);
				expect(api.journal).toEqual([
					...stepsToNewCard,
					'updateCardElement',
					'createCardElement',
					'updateCardElement',
					'setWrittenElements',
					'deleteCardElement',
					'updateCardElement',
					'setWrittenElements',
					'closeOpenCard',
				]);
			});

			it('should log the transfer failure', async () => {
				const { session, job, planWithFiles, transferFailure } = setup();

				await service.export(job, session, planWithFiles);

				expect(logger.warning).toHaveBeenCalledWith('Board import file not transferred', {
					jobId: job.id,
					transferFailure,
				});
			});

			describe.each([
				{
					case: 'the card does not have the file element anymore',
					cards: [createMock<CardResponse>({ elements: [] })],
				},
				{ case: 'the card is not found', cards: [] },
			])('when $case', ({ cards }) => {
				it('should create the link element at the end of the card', async () => {
					const { session, job, api, missingFile, storedFile, planWithFiles } = setup();
					cardClient.getAllBoardCardsByIds.mockResolvedValueOnce({ data: cards });

					await service.export(job, session, planWithFiles);

					const expectedElements = [
						textElement(text1),
						fileElement(storedFile.name),
						linkElement(missingFile.url, missingFile.name),
					];
					expect(api.tree()).toEqual(toCardTree(expectedElements));
				});
			});
		});

		describe.each([
			{
				case: 'the source does not give a file',
				url: fileUrl,
				transferFailure: BoardImportFileTransferFailure.NOT_AVAILABLE,
			},
			{
				case: 'a file is not transferred and its address is not permitted as a link',
				url: 'ftp://files.example/1',
				transferFailure: BoardImportFileTransferFailure.REFUSED,
			},
		])('when $case', ({ url, transferFailure }) => {
			const setup = () => {
				const result = setupExport();
				const planWithFile = buildPlanWithCard([{ type: PlannedElementType.FILE, url, name: 'photo.jpg' }]);
				const expectedNote = buildNote(BoardImportNoteType.ELEMENT_LEFT_OUT, PlannedElementType.FILE);
				fileTransferService.transfer.mockResolvedValueOnce({ failure: transferFailure });

				return { ...result, planWithFile, expectedNote };
			};

			it('should delete the element of the file, create no link element and store a note', async () => {
				const { session, job, api, planWithFile, expectedNote } = setup();

				await service.export(job, session, planWithFile);

				expect(api.tree()).toEqual(toCardTree([]));
				expect(cardClient.createCardElement).not.toHaveBeenCalled();
				expect(api.checkpoints[0].notes).toEqual([expectedNote]);
				expect(repo.setWrittenElements.mock.calls).toEqual([[job.id, job.attempts, 0, 1, [expectedNote]]]);
			});
		});

		describe('when a card of the plan has an H5P file', () => {
			const title = 'Title of the exercise';
			const caption = 'Caption of the source';
			const name = 'exercise.h5p';

			const setup = (fileProps: Partial<PlannedFileElement>, transferResult: { title?: string }) => {
				const result = setupExport();
				const file: PlannedFileElement = {
					type: PlannedElementType.FILE,
					url: fileUrl,
					name,
					isH5p: true,
					...fileProps,
				};
				const planWithFile = buildPlanWithCard([file]);
				const expectedNote = buildNote(
					BoardImportNoteType.ELEMENT_SIMPLIFIED,
					PlannedElementType.FILE,
					H5P_ELEMENT_KIND
				);
				fileTransferService.transfer.mockResolvedValueOnce(transferResult);

				return { ...result, planWithFile, expectedNote };
			};

			it.each([
				{ case: 'the title that the file names', fileProps: {}, transferResult: { title }, expectedCaption: title },
				{
					case: 'the caption of the source',
					fileProps: { caption },
					transferResult: { title },
					expectedCaption: caption,
				},
				{ case: 'the file name without a title', fileProps: {}, transferResult: {}, expectedCaption: name },
			])('should set $case as the caption', async ({ fileProps, transferResult, expectedCaption }) => {
				const { session, job, api, planWithFile } = setup(fileProps, transferResult);

				await service.export(job, session, planWithFile);

				expect(api.tree()).toEqual(toCardTree([fileElement(expectedCaption)]));
			});

			it('should store a note that the content is only a file', async () => {
				const { session, job, api, planWithFile, expectedNote } = setup({}, {});

				await service.export(job, session, planWithFile);

				expect(api.checkpoints[0].notes).toEqual([expectedNote]);
				expect(repo.setWrittenElements.mock.calls).toEqual([[job.id, job.attempts, 0, 1, [expectedNote]]]);
			});

			it('should not use the H5P service when it cannot import the file', async () => {
				const { session, job, planWithFile } = setup({}, {});

				await service.export(job, session, planWithFile);

				expect(h5pImportService.import).not.toHaveBeenCalled();
				expect(cardClient.createCardElement).not.toHaveBeenCalled();
			});
		});

		describe('when the H5P service can import an H5P file of a card', () => {
			const setup = (contentId: string | undefined) => {
				const result = setupExport();
				const file: PlannedFileElement = {
					type: PlannedElementType.FILE,
					url: fileUrl,
					name: 'exercise.h5p',
					isH5p: true,
				};
				const planWithFile = buildPlanWithCard([plannedText, file]);
				const expectedNote = buildNote(
					BoardImportNoteType.ELEMENT_SIMPLIFIED,
					PlannedElementType.FILE,
					H5P_ELEMENT_KIND
				);
				h5pImportService.canImport.mockReturnValueOnce(true);
				h5pImportService.import.mockImplementationOnce(() => {
					result.api.journal.push('import');

					return Promise.resolve(contentId);
				});

				return { ...result, file, planWithFile, expectedNote };
			};

			describe('when the H5P service saves the content', () => {
				it('should put an H5P element with the content at the place of the file element', async () => {
					const contentId = newId();
					const { session, job, api, planWithFile } = setup(contentId);

					await service.export(job, session, planWithFile);

					const expectedElements = [textElement(text1), { type: ContentElementType.H5P, content: { contentId } }];
					expect(api.tree()).toEqual(toCardTree(expectedElements));
					expect(fileTransferService.transfer).not.toHaveBeenCalled();
				});

				it('should ask the H5P service with the file and import it for the H5P element', async () => {
					const { session, job, api, file, planWithFile } = setup(newId());

					await service.export(job, session, planWithFile);

					const h5pElementId = api.cards[0].elements[1].id;
					expect(h5pImportService.canImport.mock.calls).toEqual([[job, file, session]]);
					expect(h5pImportService.import.mock.calls).toEqual([[job, h5pElementId, file, session]]);
				});

				it('should store the H5P element before the import, and the written element without a note before the file element is deleted', async () => {
					const { session, job, api, planWithFile } = setup(newId());

					await service.export(job, session, planWithFile);

					const h5pElementId = api.cards[0].elements[1].id;
					expect(repo.setOpenCardH5pElement.mock.calls).toEqual([
						[job.id, job.attempts, 0, { elementIndex: 1, elementId: h5pElementId }],
					]);
					expect(repo.setWrittenElements.mock.calls).toEqual([[job.id, job.attempts, 0, 2, []]]);
					expect(api.checkpoints[0].notes).toEqual([]);
					expect(api.journal).toEqual([
						...stepsToNewCard,
						'updateCardElement',
						'createCardElement',
						'setOpenCardH5pElement',
						'import',
						'updateCardElement',
						'setWrittenElements',
						'deleteCardElement',
						'closeOpenCard',
					]);
				});
			});

			describe('when the H5P service does not take the file', () => {
				it('should delete the H5P element and transfer the file to the file element', async () => {
					const { session, job, api, file, planWithFile } = setup(undefined);

					await service.export(job, session, planWithFile);

					const fileElementId = api.cards[0].elements[1].id;
					expect(api.tree()).toEqual(toCardTree([textElement(text1), fileElement(file.name)]));
					expect(fileTransferService.transfer.mock.calls).toEqual([[job, fileElementId, file, session]]);
				});

				it('should store the note that the content is only a file', async () => {
					const { session, job, api, planWithFile, expectedNote } = setup(undefined);

					await service.export(job, session, planWithFile);

					expect(api.checkpoints[0].notes).toEqual([expectedNote]);
					expect(repo.setWrittenElements.mock.calls).toEqual([[job.id, job.attempts, 0, 2, [expectedNote]]]);
				});
			});
		});

		describe('when an H5P file is not transferred', () => {
			const setup = () => {
				const result = setupExport();
				const file: PlannedFileElement = {
					type: PlannedElementType.FILE,
					url: fileUrl,
					name: 'exercise.h5p',
					isH5p: true,
				};
				const planWithFile = buildPlanWithCard([plannedText, file]);
				const expectedNote = buildNote(BoardImportNoteType.ELEMENT_LEFT_OUT, PlannedElementType.FILE, H5P_ELEMENT_KIND);
				fileTransferService.transfer.mockResolvedValueOnce({ failure: BoardImportFileTransferFailure.NOT_AVAILABLE });

				return { ...result, planWithFile, expectedNote };
			};

			it('should delete only the element of the file and store only the note that the file is left out', async () => {
				const { session, job, api, planWithFile, expectedNote } = setup();

				await service.export(job, session, planWithFile);

				expect(api.tree()).toEqual(toCardTree([textElement(text1)]));
				expect(api.checkpoints[0].notes).toEqual([expectedNote]);
				expect(repo.setWrittenElements.mock.calls).toEqual([[job.id, job.attempts, 0, 2, [expectedNote]]]);
			});
		});

		describe('when a card of the plan has a collaborative text editor without a text of the source', () => {
			it('should create an empty collaborative text editor element', async () => {
				const { session, job, api } = setupExport();
				const planWithEditor = buildPlanWithCard([{ type: PlannedElementType.COLLABORATIVE_TEXT_EDITOR }, plannedText]);

				await service.export(job, session, planWithEditor);

				const expectedElements = [{ type: ContentElementType.COLLABORATIVE_TEXT_EDITOR }, textElement(text1)];
				expect(api.tree()).toEqual(toCardTree(expectedElements));
			});
		});

		describe('when a card of the plan has a collaborative text editor with a text of the source', () => {
			const textUrl = 'https://files.example/p/pad/export/html';
			const sourceUrl = 'https://files.example/p/pad';
			const html = '<strong>Text</strong> of the source';
			const planWithEditor = buildPlanWithCard([
				{ type: PlannedElementType.COLLABORATIVE_TEXT_EDITOR, source: { url: sourceUrl, textUrl } },
				plannedText,
			]);
			const expectedNote = buildNote(
				BoardImportNoteType.ELEMENT_SIMPLIFIED,
				IntermediateElementType.COLLABORATIVE_TEXT
			);
			const emptyEditor = { type: ContentElementType.COLLABORATIVE_TEXT_EDITOR };
			const editorWithText = { ...emptyEditor, content: { html } };

			const setup = (transferFailure?: BoardImportFileTransferFailure, job?: BoardImportJob) => {
				const result = setupExport(job);
				fileTransferService.transferText.mockImplementationOnce(async (_job, _textUrl, _session, write) => {
					if (transferFailure === undefined) {
						await write(html);
					}

					return transferFailure;
				});

				return result;
			};

			describe('when the text is transferred', () => {
				it('should set the text of the source as the content of the editor and create no link', async () => {
					const { session, job, api } = setup();

					await service.export(job, session, planWithEditor);

					expect(fileTransferService.transferText).toHaveBeenCalledWith(job, textUrl, session, expect.any(Function));
					expect(api.tree()).toEqual(toCardTree([editorWithText, textElement(text1)]));
				});

				it('should store the written element without a note', async () => {
					const { session, job } = setup();

					await service.export(job, session, planWithEditor);

					expect(repo.setWrittenElements.mock.calls).toEqual([[job.id, job.attempts, 0, 1, []]]);
				});
			});

			describe('when the text is not transferred', () => {
				const transferFailure = BoardImportFileTransferFailure.REFUSED;

				it('should put a link to the text in the source before the editor, which stays empty', async () => {
					const { session, job, api } = setup(transferFailure);

					await service.export(job, session, planWithEditor);

					expect(api.tree()).toEqual(toCardTree([linkElement(sourceUrl), emptyEditor, textElement(text1)]));
				});

				it('should store a note that the element is simplified', async () => {
					const { session, job, api } = setup(transferFailure);

					await service.export(job, session, planWithEditor);

					expect(api.checkpoints[0].notes).toEqual([expectedNote]);
					expect(repo.setWrittenElements.mock.calls).toEqual([[job.id, job.attempts, 0, 1, [expectedNote]]]);
				});

				it('should log the failure without the address of the text', async () => {
					const { session, job } = setup(transferFailure);

					await service.export(job, session, planWithEditor);

					expect(logger.warning).toHaveBeenCalledWith('Board import text not transferred', {
						jobId: job.id,
						transferFailure,
					});
				});
			});

			describe('when the card is open from an attempt before', () => {
				const setupOpenCard = () => {
					const { job, openCard } = buildJobWithOpenCard(2, 0);
					const result = setup(undefined, job);
					const { elements } = result.api.findCard(openCard.cardId);
					elements[0].type = ContentElementType.COLLABORATIVE_TEXT_EDITOR;

					return { ...result, elements };
				};

				describe('when the attempt before created the link and did not store the note', () => {
					it('should write the link again, not transfer the text and store the note', async () => {
						const { session, job, api, elements } = setupOpenCard();
						elements.unshift(buildLinkElement(''));

						await service.export(job, session, planWithEditor);

						expect(fileTransferService.transferText).not.toHaveBeenCalled();
						expect(toContents(elements)).toEqual([linkElement(sourceUrl), emptyEditor, textElement(text1)]);
						expect(api.checkpoints[0].notes).toEqual([expectedNote]);
						expect(repo.setWrittenElements.mock.calls).toEqual([[job.id, job.attempts, 0, 1, [expectedNote]]]);
					});
				});

				describe('when the element before the editor is not a link from an attempt before', () => {
					it('should set the text', async () => {
						const { session, job, elements } = setupOpenCard();

						await service.export(job, session, planWithEditor);

						expect(toContents(elements)).toEqual([editorWithText, textElement(text1)]);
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
								elements: [{ type: PlannedElementType.VIDEO_CONFERENCE, title: cardTitle }, plannedText],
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

			const setup = (boardProps: Pick<FakeBoardApi, 'features' | 'allowedOperations'>, job?: BoardImportJob) => {
				const result = setupExport(job);
				result.api.features = boardProps.features;
				result.api.allowedOperations = boardProps.allowedOperations;

				return result;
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
				it('should create the video conference elements and write only a title that is not empty', async () => {
					const { token, session, job, api } = setup(availableBoardProps);

					await service.export(job, session, planWithVideoConference);

					const videoConference = { type: ContentElementType.VIDEO_CONFERENCE };
					const expectedCards = [
						{ title: cardTitle, elements: [{ ...videoConference, content: { title: cardTitle } }, textElement(text1)] },
						{ elements: [videoConference] },
					];
					expect(boardsClient.getBoardSkeletonById.mock.calls).toEqual([[token, api.boardId]]);
					expect(api.tree()).toEqual(toTree(expectedCards));
				});

				it('should store a note about the simplified element with the open card of each card', async () => {
					const { session, job, api } = setup(availableBoardProps);

					await service.export(job, session, planWithVideoConference);

					expect(api.checkpoints[0].notes).toEqual(buildNotes(BoardImportNoteType.ELEMENT_SIMPLIFIED));
					expect(repo.setWrittenElements).not.toHaveBeenCalled();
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
				it('should create the cards without a video conference element', async () => {
					const { session, job, api } = setup(boardProps);

					await service.export(job, session, planWithVideoConference);

					const expectedCards = [{ title: cardTitle, elements: [textElement(text1)] }, { elements: [] }];
					expect(api.tree()).toEqual(toTree(expectedCards));
				});

				it('should store the open card of each card with a note and without an ID for the element that is left out', async () => {
					const { session, job, api } = setup(boardProps);

					await service.export(job, session, planWithVideoConference);

					const [card1, card2] = api.cards;
					const [note1, note2] = buildNotes(BoardImportNoteType.ELEMENT_LEFT_OUT);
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
				it('should use the board that it read for the check of the board', async () => {
					const boardId = newId();
					const jobWithBoard = boardImportJobFactory.build({
						boardId,
						checkpoints: [{ columnId: newId(), cardIds: [newId()], notes: [] }],
					});
					const { token, session, job, api } = setup(availableBoardProps, jobWithBoard);

					await service.export(job, session, planWithVideoConference);

					expect(boardsClient.getBoardSkeletonById.mock.calls).toEqual([[token, boardId]]);
					expect(api.cards[1].elements).toEqual([
						expect.objectContaining({ type: ContentElementType.VIDEO_CONFERENCE }),
					]);
				});
			});
		});

		describe('when the job has checkpoints', () => {
			const setup = (checkpoints: BoardImportCheckpoint[]) => {
				const job = boardImportJobFactory.build({ boardId: newId(), checkpoints });

				return setupExport(job);
			};

			const buildCheckpoint = (cardCount: number, openCard?: BoardImportCheckpoint['openCard']) => {
				const cardIds = Array.from({ length: cardCount }, () => newId());
				const checkpoint: BoardImportCheckpoint = { columnId: newId(), cardIds, notes: [], openCard };

				return checkpoint;
			};

			it.each([
				{
					case: 'end in a column',
					checkpoints: [buildCheckpoint(1)],
					expectedSteps: [...stepsOfCard2, ...stepsOfSecondColumn],
				},
				{
					case: 'end after a column',
					checkpoints: [buildCheckpoint(2)],
					expectedSteps: stepsOfSecondColumn,
				},
				{
					case: 'end with an open card that has all elements written',
					checkpoints: [buildCheckpoint(2), buildCheckpoint(0, buildOpenCard(1, 1))],
					expectedSteps: ['updateCardTitle', 'closeOpenCard'],
				},
				{
					case: 'have each column and card of the plan',
					checkpoints: [buildCheckpoint(2), buildCheckpoint(1)],
					expectedSteps: [],
				},
			])('should do only the steps after the checkpoints, when they $case', async ({ checkpoints, expectedSteps }) => {
				const { session, job, api } = setup(checkpoints);

				await service.export(job, session, plan);

				expect(api.journal).toEqual(expectedSteps);
			});

			it('should keep the board of the job and change no column and no card that has a checkpoint', async () => {
				const { token, session, job, api } = setup([buildCheckpoint(1)]);

				await service.export(job, session, plan);

				const [, secondColumn] = treeOfPlan.columns;
				const [, card2] = treeOfPlan.columns[0].cards;
				expect(boardsClient.getBoardSkeletonById).toHaveBeenCalledWith(token, job.boardId);
				expect(api.tree()).toEqual([{ columns: [{ cards: [{ elements: [] }, card2] }, secondColumn] }]);
			});

			it('should add the new columns and cards to the checkpoints', async () => {
				const { session, job, api } = setup([buildCheckpoint(1)]);

				await service.export(job, session, plan);

				const [firstColumn, secondColumn] = api.boards[0].columns;
				expect(api.boardId).toEqual(job.boardId);
				expect(api.checkpoints).toEqual([
					{ columnId: firstColumn.id, cardIds: [job.checkpoints[0].cardIds[0], firstColumn.cards[1].id], notes: [] },
					{ columnId: secondColumn.id, cardIds: [secondColumn.cards[0].id], notes: [] },
				]);
			});
		});

		describe('when the job has an open card with files', () => {
			const type = PlannedElementType.FILE;
			const writtenFile: PlannedFileElement = { type, url: fileUrl, name: 'written.pdf' };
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
				const { job, openCard } = buildJobWithOpenCard(3, 1);
				const result = setupExport(job);
				for (const element of result.api.findCard(openCard.cardId).elements) {
					element.type = ContentElementType.FILE;
				}

				return { ...result, openCard };
			};

			it('should set the title and the colour of the open card and the captions of the elements that are not written', async () => {
				const { session, job, api } = setup();

				await service.export(job, session, planWithFiles);

				const expectedElements = [fileElement(), fileElement(interruptedFile.name), fileElement(nextFile.name)];
				expect(api.tree()).toEqual([
					{
						columns: [
							{
								cards: [
									{ title: 'Card 1', backgroundColor: Colors.CYAN, elements: expectedElements },
									{ title: 'Card 2', elements: [] },
								],
							},
						],
					},
				]);
			});

			it('should transfer only the files that the elements after the written ones do not have', async () => {
				const { session, job, openCard } = setup();

				await service.export(job, session, planWithFiles);

				expect(fileTransferService.transferIfMissing.mock.calls).toEqual([
					[job, openCard.elementIds[1], interruptedFile, session],
					[job, openCard.elementIds[2], nextFile, session],
				]);
				expect(fileTransferService.transfer).not.toHaveBeenCalled();
			});

			it('should store the written elements and the checkpoints of the open card and the next card', async () => {
				const { session, job, api, openCard } = setup();

				await service.export(job, session, planWithFiles);

				const nextCardId = api.cards[1].id;
				expect(repo.setWrittenElements.mock.calls).toEqual([
					[job.id, job.attempts, 0, 2, []],
					[job.id, job.attempts, 0, 3, []],
				]);
				expect(api.checkpoints[0].cardIds).toEqual([openCard.cardId, nextCardId]);
			});
		});

		describe('when a file of an open card is not transferred', () => {
			const file: PlannedFileElement = { type: PlannedElementType.FILE, url: fileUrl, name: 'large.mp4' };
			const planWithFile = buildPlanWithCard([{ type: PlannedElementType.LINK, url: fileUrl }, file]);
			const linkToFile = linkElement(file.url, file.name);

			const setup = () => {
				const { job, openCard } = buildJobWithOpenCard(2, 1);
				const result = setupExport(job);
				const { elements } = result.api.findCard(openCard.cardId);
				const [plannedLink] = elements;
				plannedLink.type = ContentElementType.LINK;
				plannedLink.content = { url: file.url, title: '' };
				fileTransferService.transferIfMissing.mockResolvedValueOnce({
					failure: BoardImportFileTransferFailure.TOO_LARGE,
				});

				return { ...result, elements, plannedLink };
			};

			describe('when an attempt before created its link and did not store the note', () => {
				it.each(['', file.url])('should write the link with the address %j again', async (linkUrl) => {
					const { session, job, elements, plannedLink } = setup();
					elements.splice(1, 0, buildLinkElement(linkUrl));

					await service.export(job, session, planWithFile);

					expect(cardClient.createCardElement).not.toHaveBeenCalled();
					expect(elements).toEqual([plannedLink, expect.objectContaining(linkToFile)]);
				});
			});

			describe('when the link before the file element is a link of the plan', () => {
				it('should create a new link element', async () => {
					const { session, job, elements, plannedLink } = setup();

					await service.export(job, session, planWithFile);

					expect(elements).toEqual([plannedLink, expect.objectContaining(linkToFile)]);
					expect(cardClient.createCardElement).toHaveBeenCalledTimes(1);
				});
			});

			describe('when the link before the file element has another address', () => {
				it('should create a new link element', async () => {
					const { session, job, elements, plannedLink } = setup();
					const otherLink = buildLinkElement('https://other.example');
					elements.splice(1, 0, otherLink);

					await service.export(job, session, planWithFile);

					expect(elements).toEqual([plannedLink, otherLink, expect.objectContaining(linkToFile)]);
				});
			});
		});

		describe('when an attempt before created a link for a file of an open card', () => {
			const planWithFile = buildPlanWithCard([{ type: PlannedElementType.FILE, url: fileUrl, name: '' }]);

			const setup = (transferFailure?: BoardImportFileTransferFailure) => {
				const { job, openCard } = buildJobWithOpenCard(1, 0);
				const result = setupExport(job);
				const { elements } = result.api.findCard(openCard.cardId);
				const [file] = elements;
				file.type = ContentElementType.FILE;
				elements.unshift(buildLinkElement(''));
				fileTransferService.transferIfMissing.mockResolvedValueOnce({ failure: transferFailure });

				return { ...result, elements, file };
			};

			describe('when this attempt transfers the file', () => {
				it('should delete the link before it stores the written element', async () => {
					const { session, job, api, elements, file } = setup();

					await service.export(job, session, planWithFile);

					expect(elements).toEqual([file]);
					expect(api.journal).toEqual(['updateCardTitle', 'deleteCardElement', 'setWrittenElements', 'closeOpenCard']);
				});
			});

			describe('when the source does not give the file', () => {
				it('should delete the link and the file element and create no link', async () => {
					const { session, job, elements } = setup(BoardImportFileTransferFailure.NOT_AVAILABLE);

					await service.export(job, session, planWithFile);

					expect(elements).toEqual([]);
					expect(cardClient.createCardElement).not.toHaveBeenCalled();
				});
			});
		});

		describe('when an open card has an H5P file', () => {
			const file: PlannedFileElement = {
				type: PlannedElementType.FILE,
				url: fileUrl,
				name: 'exercise.h5p',
				isH5p: true,
			};
			const planWithFile = buildPlanWithCard([file]);

			const setup = (
				elementBefore: { type: ContentElementType; content: object } | undefined,
				{ canImport = true, isStoredH5pElement = false } = {}
			) => {
				const openCard: BoardImportOpenCard = buildOpenCard(1, 0);
				const elementBeforeId = newId();
				if (isStoredH5pElement) {
					openCard.h5pElement = { elementIndex: 0, elementId: elementBeforeId };
				}
				const job = boardImportJobFactory.build({
					boardId: newId(),
					checkpoints: [{ columnId: newId(), cardIds: [], notes: [], openCard }],
				});
				const result = setupExport(job);
				const { elements } = result.api.findCard(openCard.cardId);
				const [fileOfCard] = elements;
				fileOfCard.type = ContentElementType.FILE;
				if (elementBefore !== undefined) {
					elements.unshift({ id: elementBeforeId, ...elementBefore });
				}
				const contentId = newId();
				h5pImportService.canImport.mockReturnValueOnce(canImport);
				h5pImportService.import.mockImplementationOnce(() => {
					result.api.journal.push('import');

					return Promise.resolve(contentId);
				});
				const h5pWithContent = { type: ContentElementType.H5P, content: { contentId } };

				return { ...result, elements, fileOfCard, elementBeforeId, contentId, h5pWithContent };
			};

			describe('when an attempt before set the content of the H5P element', () => {
				it('should not import the file again, and delete the file element', async () => {
					const elementBefore = { type: ContentElementType.H5P, content: { contentId: newId() } };
					const { session, job, elements, elementBeforeId } = setup(elementBefore, { isStoredH5pElement: true });

					await service.export(job, session, planWithFile);

					expect(h5pImportService.import).not.toHaveBeenCalled();
					expect(cardClient.createCardElement).not.toHaveBeenCalled();
					expect(elements).toEqual([{ id: elementBeforeId, ...elementBefore }]);
					expect(repo.setWrittenElements.mock.calls).toEqual([[job.id, job.attempts, 0, 1, []]]);
				});
			});

			describe('when the H5P element with content before the file element is not the stored one', () => {
				it('should keep that H5P element of another file and import the file for a new H5P element', async () => {
					const elementBefore = { type: ContentElementType.H5P, content: { contentId: newId() } };
					const { session, job, elements, elementBeforeId, h5pWithContent } = setup(elementBefore);

					await service.export(job, session, planWithFile);

					const [, newH5pElement] = elements;
					expect(elements).toEqual([
						{ id: elementBeforeId, ...elementBefore },
						expect.objectContaining(h5pWithContent),
					]);
					expect(h5pImportService.import.mock.calls).toEqual([[job, newH5pElement.id, file, session]]);
				});
			});

			describe('when an attempt before created the H5P element and did not set its content', () => {
				it.each([{ contentId: null }, {}])('should import the file for that H5P element (%o)', async (content) => {
					const { session, job, elements, elementBeforeId, h5pWithContent } = setup({
						type: ContentElementType.H5P,
						content,
					});

					await service.export(job, session, planWithFile);

					expect(cardClient.createCardElement).not.toHaveBeenCalled();
					expect(h5pImportService.import.mock.calls).toEqual([[job, elementBeforeId, file, session]]);
					expect(elements).toEqual([{ id: elementBeforeId, ...h5pWithContent }]);
				});
			});

			describe('when an attempt before reused the H5P element and did not store it', () => {
				it('should store the H5P element in the open card before the import', async () => {
					const { session, job, api, elementBeforeId } = setup({ type: ContentElementType.H5P, content: {} });

					await service.export(job, session, planWithFile);

					expect(repo.setOpenCardH5pElement.mock.calls).toEqual([
						[job.id, job.attempts, 0, { elementIndex: 0, elementId: elementBeforeId }],
					]);
					expect(api.journal.indexOf('setOpenCardH5pElement')).toBeLessThan(api.journal.indexOf('import'));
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
					const { session, job, api, elements, h5pWithContent } = setup({
						type: ContentElementType.LINK,
						content: { url: '', title: '' },
					});

					await service.export(job, session, planWithFile);

					expect(elements).toEqual([expect.objectContaining(h5pWithContent)]);
					expect(api.journal).toEqual([
						'updateCardTitle',
						'deleteCardElement',
						'createCardElement',
						'setOpenCardH5pElement',
						'import',
						'updateCardElement',
						'setWrittenElements',
						'deleteCardElement',
						'closeOpenCard',
					]);
				});
			});

			describe('when the card has no element of an attempt before', () => {
				it('should create the H5P element, store it before the import and import the file for it', async () => {
					const { session, job, api, elements, h5pWithContent } = setup(undefined);

					await service.export(job, session, planWithFile);

					const [newH5pElement] = elements;
					expect(elements).toEqual([expect.objectContaining(h5pWithContent)]);
					expect(h5pImportService.import.mock.calls).toEqual([[job, newH5pElement.id, file, session]]);
					expect(repo.setOpenCardH5pElement.mock.calls).toEqual([
						[job.id, job.attempts, 0, { elementIndex: 0, elementId: newH5pElement.id }],
					]);
					expect(api.journal.indexOf('setOpenCardH5pElement')).toBeLessThan(api.journal.indexOf('import'));
				});
			});

			describe('when the H5P service cannot import the file in this attempt', () => {
				describe('when an attempt before set the content of the H5P element', () => {
					it('should keep the H5P element, transfer no file and delete the file element', async () => {
						const elementBefore = { type: ContentElementType.H5P, content: { contentId: newId() } };
						const { session, job, elements, elementBeforeId } = setup(elementBefore, {
							canImport: false,
							isStoredH5pElement: true,
						});

						await service.export(job, session, planWithFile);

						expect(fileTransferService.transferIfMissing).not.toHaveBeenCalled();
						expect(elements).toEqual([{ id: elementBeforeId, ...elementBefore }]);
						expect(repo.setWrittenElements.mock.calls).toEqual([[job.id, job.attempts, 0, 1, []]]);
					});
				});

				describe('when an attempt before created the H5P element and did not set its content', () => {
					it('should delete the H5P element and transfer the file to the file element', async () => {
						const { session, job, elements, fileOfCard } = setup(
							{ type: ContentElementType.H5P, content: { contentId: null } },
							{ canImport: false }
						);

						await service.export(job, session, planWithFile);

						expect(h5pImportService.import).not.toHaveBeenCalled();
						expect(elements).toEqual([fileOfCard]);
						expect(fileTransferService.transferIfMissing.mock.calls).toEqual([[job, fileOfCard.id, file, session]]);
					});
				});
			});
		});

		describe('when the board of the job does not exist anymore', () => {
			const setup = () => {
				const job = boardImportJobFactory.build({
					boardId: newId(),
					checkpoints: [{ columnId: newId(), cardIds: [newId(), newId()], notes: [] }],
				});
				const result = setupExport(job);
				result.api.removeBoards();

				return result;
			};

			it('should remove the board and its checkpoints from the job, then create a new board with the full plan', async () => {
				const { session, job, api } = setup();

				await service.export(job, session, plan);

				expect(api.journal).toEqual(['resetBoard', ...stepsOfPlan]);
				expect(api.tree()).toEqual([expect.objectContaining(treeOfPlan)]);
				expect(api.boardId).toEqual(api.boards[0].id);
				expect(api.boardId).not.toEqual(job.boardId);
			});
		});

		describe('when the board of the job cannot be read for another reason', () => {
			const setup = () => {
				const result = setupExport(boardImportJobFactory.build({ boardId: newId() }));
				const error = axiosErrorFactory.build({
					response: axiosResponseFactory.build({ status: HttpStatus.SERVICE_UNAVAILABLE }),
				});
				boardsClient.getBoardSkeletonById.mockRejectedValueOnce(error);

				return { ...result, error };
			};

			it('should pass the error and keep the board of the job', async () => {
				const { session, job, api, error } = setup();

				await expect(service.export(job, session, plan)).rejects.toBe(error);

				expect(api.journal).toEqual([]);
			});
		});

		describe('when a request for a column fails', () => {
			const setup = () => {
				const result = setupExport();
				const error = new Error('request failed');
				columnClient.updateBoardColumnTitle.mockRejectedValueOnce(error);

				return { ...result, error };
			};

			it('should pass the error, store no checkpoint for the column and create no cards', async () => {
				const { session, job, api, error } = setup();

				await expect(service.export(job, session, plan)).rejects.toBe(error);

				expect(api.journal).toEqual(['createBoard', 'setBoardId', 'createBoardColumn']);
			});
		});

		describe('when a request for a card fails after the card is created', () => {
			const setup = () => {
				const result = setupExport();
				const error = new Error('request failed');
				cardClient.updateCardElement.mockRejectedValueOnce(error);

				return { ...result, error };
			};

			it('should pass the error and keep the card as the open card of its column', async () => {
				const { session, job, api, error } = setup();

				await expect(service.export(job, session, plan)).rejects.toBe(error);

				const [card] = api.cards;
				expect(api.checkpoints).toEqual([
					expect.objectContaining({ cardIds: [], openCard: expect.objectContaining({ cardId: card.id }) }),
				]);
			});
		});
	});
});
