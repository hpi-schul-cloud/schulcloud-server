import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { ObjectId } from '@mikro-orm/mongodb';
import {
	type BoardFeature,
	type BoardResponse,
	type BoardsClientAdapter,
	type CardClientAdapter,
	type CardControllerCreateElement201Response,
	type CardResponse,
	type Colors,
	type ColumnClientAdapter,
	type ColumnResponse,
	ContentElementType,
} from '@infra/common-cartridge-clients';
import { HttpStatus } from '@nestjs/common';
import { type EntityId } from '@shared/domain/types';
import { axiosErrorFactory } from '@testing/factory/axios-error.factory';
import { axiosResponseFactory } from '@testing/factory/axios-response.factory';
import { type BoardImportJob } from '../domain/do';
import { type BoardImportJobRepo } from '../domain/interface';
import { type BoardImportCheckpoint } from '../domain/type';

type BoardParams = Parameters<BoardsClientAdapter['createBoard']>[1];

export interface FakeElement {
	id: EntityId;
	type: ContentElementType;
	content?: object;
}

export interface FakeCard {
	id: EntityId;
	title?: string;
	backgroundColor?: Colors;
	elements: FakeElement[];
}

export interface FakeColumn {
	id: EntityId;
	title?: string;
	cards: FakeCard[];
}

export interface FakeBoard {
	id: EntityId;
	params?: BoardParams;
	columns: FakeColumn[];
}

interface FakeBoardApiMocks {
	boardsClient: DeepMocked<BoardsClientAdapter>;
	columnClient: DeepMocked<ColumnClientAdapter>;
	cardClient: DeepMocked<CardClientAdapter>;
	repo: DeepMocked<BoardImportJobRepo>;
}

const newId = (): EntityId => new ObjectId().toHexString();

const EMPTY_LINK = { url: '', title: '', description: '', imageUrl: '', originalImageUrl: '' };

// Keeps the boards that the board API clients write and the board data that the job repo stores for one job.
// It starts with the board, the columns and the cards of the checkpoints of the job.
export class FakeBoardApi {
	public readonly boards: FakeBoard[] = [];

	// The names of the writes to the board and to the job, in their order.
	public readonly journal: string[] = [];

	public boardId?: EntityId;

	public checkpoints: BoardImportCheckpoint[];

	public features: BoardFeature[] = [];

	public allowedOperations?: { manageVideoConference: boolean };

	// A new card gets only this number of its required empty elements.
	public maxElementsOfNewCard = Number.POSITIVE_INFINITY;

	constructor(
		private readonly job: BoardImportJob,
		private readonly token: string
	) {
		this.boardId = job.boardId;
		this.checkpoints = structuredClone(job.checkpoints);
		if (job.boardId !== undefined) {
			const columns = job.checkpoints.map((checkpoint) => this.buildColumnOfCheckpoint(checkpoint));
			this.boards.push({ id: job.boardId, columns });
		}
	}

	public removeBoards(): void {
		this.boards.length = 0;
	}

	get cards(): FakeCard[] {
		const cards = this.columns.flatMap((column) => column.cards);

		return cards;
	}

	public findCard(cardId: EntityId): FakeCard {
		const card = this.cards.find((existing) => existing.id === cardId);
		if (card === undefined) {
			throw new Error(`The fake board API has no card ${cardId}`);
		}

		return card;
	}

	// The boards without the IDs.
	public tree(): unknown[] {
		const tree = this.boards.map((board) => {
			return {
				...board.params,
				columns: board.columns.map((column) => {
					return {
						title: column.title,
						cards: column.cards.map((card) => {
							return {
								title: card.title,
								backgroundColor: card.backgroundColor,
								elements: card.elements.map((element) => {
									return { type: element.type, content: element.content };
								}),
							};
						}),
					};
				}),
			};
		});

		return tree;
	}

	public install(mocks: FakeBoardApiMocks): void {
		this.installBoardsClient(mocks.boardsClient);
		this.installColumnClient(mocks.columnClient);
		this.installCardClient(mocks.cardClient);
		this.installRepo(mocks.repo);
	}

	private get columns(): FakeColumn[] {
		const columns = this.boards.flatMap((board) => board.columns);

		return columns;
	}

	private buildColumnOfCheckpoint(checkpoint: BoardImportCheckpoint): FakeColumn {
		const cards: FakeCard[] = checkpoint.cardIds.map((id) => {
			return { id, elements: [] };
		});
		if (checkpoint.openCard !== undefined) {
			const elements = checkpoint.openCard.elementIds
				.filter((id) => id !== undefined)
				.map((id) => this.buildElement(ContentElementType.RICH_TEXT, id));
			cards.push({ id: checkpoint.openCard.cardId, elements });
		}

		return { id: checkpoint.columnId, cards };
	}

	private buildElement(type: ContentElementType, id = newId()): FakeElement {
		const element: FakeElement = { id, type };
		if (type === ContentElementType.LINK) {
			element.content = { ...EMPTY_LINK };
		}

		return element;
	}

	private findElement(elementId: EntityId): { card: FakeCard; index: number } {
		for (const card of this.cards) {
			const index = card.elements.findIndex((element) => element.id === elementId);
			if (index !== -1) {
				return { card, index };
			}
		}

		throw new Error(`The fake board API has no element ${elementId}`);
	}

	private toCardResponse(card: FakeCard): CardResponse {
		const elements = card.elements.map((element) =>
			createMock<CardResponse['elements'][number]>({ id: element.id, type: element.type, content: element.content })
		);
		const response = createMock<CardResponse>({ id: card.id, title: card.title, elements });

		return response;
	}

	private installBoardsClient(boardsClient: DeepMocked<BoardsClientAdapter>): void {
		boardsClient.createBoard.mockImplementation((token, params) => {
			if (token !== this.token) {
				return this.rejectToken();
			}
			this.journal.push('createBoard');
			const board: FakeBoard = { id: newId(), params, columns: [] };
			this.boards.push(board);

			return Promise.resolve({ id: board.id });
		});
		boardsClient.getBoardSkeletonById.mockImplementation((token, boardId) => {
			if (token !== this.token) {
				return this.rejectToken();
			}
			const board = this.boards.find((existing) => existing.id === boardId);
			if (board === undefined) {
				const response = axiosResponseFactory.build({ status: HttpStatus.NOT_FOUND });

				return Promise.reject(axiosErrorFactory.build({ response }));
			}
			const response = createMock<BoardResponse>({
				id: board.id,
				features: this.features,
				allowedOperations: this.allowedOperations,
			});

			return Promise.resolve(response);
		});
		boardsClient.createBoardColumn.mockImplementation((token, boardId) => {
			if (token !== this.token) {
				return this.rejectToken();
			}
			this.journal.push('createBoardColumn');
			const column: FakeColumn = { id: newId(), cards: [] };
			this.boards.find((board) => board.id === boardId)?.columns.push(column);

			return Promise.resolve(createMock<ColumnResponse>({ id: column.id }));
		});
	}

	private installColumnClient(columnClient: DeepMocked<ColumnClientAdapter>): void {
		columnClient.updateBoardColumnTitle.mockImplementation((token, columnId, params) => {
			if (token !== this.token) {
				return this.rejectToken();
			}
			this.journal.push('updateBoardColumnTitle');
			const column = this.columns.find((existing) => existing.id === columnId);
			if (column !== undefined) {
				column.title = params.title;
			}

			return Promise.resolve();
		});
		columnClient.createCard.mockImplementation((token, columnId, params) => {
			if (token !== this.token) {
				return this.rejectToken();
			}
			this.journal.push('createCard');
			const types = (params.requiredEmptyElements ?? []).slice(0, this.maxElementsOfNewCard);
			const card: FakeCard = { id: newId(), elements: types.map((type) => this.buildElement(type)) };
			this.columns.find((column) => column.id === columnId)?.cards.push(card);

			return Promise.resolve(this.toCardResponse(card));
		});
	}

	private installCardClient(cardClient: DeepMocked<CardClientAdapter>): void {
		cardClient.getAllBoardCardsByIds.mockImplementation((token, cardIds) => {
			if (token !== this.token) {
				return this.rejectToken();
			}
			const data = cardIds.map((cardId) => this.toCardResponse(this.findCard(cardId)));

			return Promise.resolve({ data });
		});
		cardClient.createCardElement.mockImplementation((token, cardId, params) => {
			if (token !== this.token) {
				return this.rejectToken();
			}
			this.journal.push('createCardElement');
			const { elements } = this.findCard(cardId);
			const element = this.buildElement(params.type);
			elements.splice(params.toPosition ?? elements.length, 0, element);

			return Promise.resolve(createMock<CardControllerCreateElement201Response>({ id: element.id }));
		});
		cardClient.updateCardTitle.mockImplementation((token, cardId, params) => {
			if (token !== this.token) {
				return this.rejectToken();
			}
			this.journal.push('updateCardTitle');
			this.findCard(cardId).title = params.title;

			return Promise.resolve();
		});
		cardClient.updateCardColor.mockImplementation((token, cardId, params) => {
			if (token !== this.token) {
				return this.rejectToken();
			}
			this.journal.push('updateCardColor');
			this.findCard(cardId).backgroundColor = params.backgroundColor;

			return Promise.resolve();
		});
		cardClient.updateCardElement.mockImplementation(
			(token, elementId, params: { data: { type: ContentElementType; content: object } }) => {
				if (token !== this.token) {
					return this.rejectToken();
				}
				this.journal.push('updateCardElement');
				const { card, index } = this.findElement(elementId);
				const element = card.elements[index];
				// The board API refuses content of another type than the element.
				if (params.data.type !== element.type) {
					throw new Error(`The fake board API has no ${params.data.type} element ${elementId}`);
				}
				element.content = params.data.content;

				return Promise.resolve(createMock());
			}
		);
		cardClient.deleteCardElement.mockImplementation((token, elementId) => {
			if (token !== this.token) {
				return this.rejectToken();
			}
			this.journal.push('deleteCardElement');
			const { card, index } = this.findElement(elementId);
			card.elements.splice(index, 1);

			return Promise.resolve();
		});
	}

	// Each write of the repo applies only to the attempt of the job, as in the real repo.
	private installRepo(repo: DeepMocked<BoardImportJobRepo>): void {
		repo.setBoardId.mockImplementation((id, attempts, boardId) => {
			this.write('setBoardId', id, attempts);
			this.boardId = boardId;

			return Promise.resolve();
		});
		repo.resetBoard.mockImplementation((id, attempts) => {
			this.write('resetBoard', id, attempts);
			this.boardId = undefined;
			this.checkpoints = [];

			return Promise.resolve();
		});
		repo.addColumnCheckpoint.mockImplementation((id, attempts, columnId) => {
			this.write('addColumnCheckpoint', id, attempts);
			this.checkpoints.push({ columnId, cardIds: [], notes: [] });

			return Promise.resolve();
		});
		repo.setOpenCard.mockImplementation((id, attempts, columnIndex, openCard, notes) => {
			this.write('setOpenCard', id, attempts);
			const checkpoint = this.checkpoints[columnIndex];
			checkpoint.openCard = structuredClone(openCard);
			checkpoint.notes.push(...notes);

			return Promise.resolve();
		});
		repo.setWrittenElements.mockImplementation((id, attempts, columnIndex, writtenElements, notes) => {
			this.write('setWrittenElements', id, attempts);
			const checkpoint = this.checkpoints[columnIndex];
			if (checkpoint.openCard !== undefined) {
				checkpoint.openCard.writtenElements = writtenElements;
			}
			checkpoint.notes.push(...notes);

			return Promise.resolve();
		});
		repo.setOpenCardH5pElement.mockImplementation((id, attempts, columnIndex, h5pElement) => {
			this.write('setOpenCardH5pElement', id, attempts);
			const { openCard } = this.checkpoints[columnIndex];
			if (openCard !== undefined) {
				openCard.h5pElement = { ...h5pElement };
			}

			return Promise.resolve();
		});
		repo.closeOpenCard.mockImplementation((id, attempts, columnIndex, cardId) => {
			this.write('closeOpenCard', id, attempts);
			const checkpoint = this.checkpoints[columnIndex];
			checkpoint.cardIds.push(cardId);
			delete checkpoint.openCard;

			return Promise.resolve();
		});
	}

	// The board API refuses each request without the token of the session.
	private rejectToken(): Promise<never> {
		const response = axiosResponseFactory.build({ status: HttpStatus.UNAUTHORIZED });

		return Promise.reject(axiosErrorFactory.build({ response }));
	}

	private write(name: string, id: EntityId, attempts: number): void {
		if (id !== this.job.id || attempts !== this.job.attempts) {
			throw new Error(`The write ${name} is not for the attempt of the job`);
		}
		this.journal.push(name);
	}
}
