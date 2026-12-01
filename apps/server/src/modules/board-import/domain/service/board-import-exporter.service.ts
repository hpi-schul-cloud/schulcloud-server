import {
	BoardFeature,
	BoardLayout,
	type BoardResponse,
	BoardsClientAdapter,
	CardClientAdapter,
	Colors,
	ColumnClientAdapter,
	ContentElementType,
	type FileElementContentBody,
	type LinkElementContentBody,
	type RichTextElementContentBody,
	type VideoConferenceElementContentBody,
} from '@infra/common-cartridge-clients';
import { Logger } from '@infra/logger';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { type EntityId, InputFormat } from '@shared/domain/types';
import { type AxiosError, isAxiosError } from 'axios';
import { type BoardImportJob } from '../do';
import { BOARD_IMPORT_JOB_REPO, type BoardImportJobRepo } from '../interface';
import {
	type BoardImportCheckpoint,
	type BoardImportNote,
	BoardImportNoteType,
	type BoardPlan,
	type PlannedCard,
	PlannedCardColor,
	type PlannedColumn,
	type PlannedElement,
	PlannedElementType,
} from '../type';
import { BoardImportFileTransferService } from './board-import-file-transfer.service';
import { BoardImportLinkPreviewService } from './board-import-link-preview.service';
import { type BoardImportUserSession } from './board-import-user-session';

const CONTENT_ELEMENT_TYPES: Record<PlannedElementType, ContentElementType> = {
	[PlannedElementType.TEXT]: ContentElementType.RICH_TEXT,
	[PlannedElementType.LINK]: ContentElementType.LINK,
	[PlannedElementType.VIDEO_CONFERENCE]: ContentElementType.VIDEO_CONFERENCE,
	[PlannedElementType.FILE]: ContentElementType.FILE,
};

type ElementData =
	FileElementContentBody | LinkElementContentBody | RichTextElementContentBody | VideoConferenceElementContentBody;

const isVideoConference = (element: PlannedElement): boolean => element.type === PlannedElementType.VIDEO_CONFERENCE;

const CARD_COLORS: Record<PlannedCardColor, Colors> = {
	[PlannedCardColor.LIGHT_GREEN]: Colors.LIGHT_GREEN,
	[PlannedCardColor.GREEN]: Colors.GREEN,
	[PlannedCardColor.CYAN]: Colors.CYAN,
	[PlannedCardColor.BLUE]: Colors.BLUE,
	[PlannedCardColor.INDIGO]: Colors.INDIGO,
	[PlannedCardColor.PURPLE]: Colors.PURPLE,
	[PlannedCardColor.PINK]: Colors.PINK,
	[PlannedCardColor.DEEP_ORANGE]: Colors.DEEP_ORANGE,
	[PlannedCardColor.AMBER]: Colors.AMBER,
	[PlannedCardColor.BLUE_GREY]: Colors.BLUE_GREY,
	[PlannedCardColor.GREY]: Colors.GREY,
};

// Creates the board of a board plan through the API of the board, and continues it from the checkpoints of the job.
// See ADR 0015, ADR 0016, ADR 0018 and ADR 0019.
@Injectable()
export class BoardImportExporterService {
	constructor(
		@Inject(BOARD_IMPORT_JOB_REPO) private readonly boardImportJobRepo: BoardImportJobRepo,
		private readonly boardsClient: BoardsClientAdapter,
		private readonly columnClient: ColumnClientAdapter,
		private readonly cardClient: CardClientAdapter,
		private readonly linkPreviewService: BoardImportLinkPreviewService,
		private readonly fileTransferService: BoardImportFileTransferService,
		private readonly logger: Logger
	) {}

	public async export(job: BoardImportJob, session: BoardImportUserSession, plan: BoardPlan): Promise<void> {
		const { boardId, checkpoints, board } = await this.findOrCreateBoard(job, session, plan);
		const isVideoConferenceAvailable = await this.isVideoConferenceAvailable(plan, boardId, board, session);

		for (const [columnIndex, plannedColumn] of plan.columns.entries()) {
			const checkpoint = checkpoints.at(columnIndex);
			const columnId = checkpoint?.columnId ?? (await this.createColumn(job, boardId, plannedColumn, session));
			const cardsWithoutCheckpoint = plannedColumn.cards.slice(checkpoint?.cardIds.length ?? 0);

			for (const plannedCard of cardsWithoutCheckpoint) {
				const { card, notes } = this.fitCardToBoard(plannedColumn, plannedCard, isVideoConferenceAvailable);

				await this.createCard(job, columnIndex, columnId, plannedColumn.title, card, notes, session);
			}
		}
	}

	private async createColumn(
		job: BoardImportJob,
		boardId: EntityId,
		plannedColumn: PlannedColumn,
		session: BoardImportUserSession
	): Promise<EntityId> {
		const column = await session.call((token) => this.boardsClient.createBoardColumn(token, boardId));
		if (plannedColumn.title !== '') {
			await session.call((token) =>
				this.columnClient.updateBoardColumnTitle(token, column.id, { title: plannedColumn.title })
			);
		}

		await this.boardImportJobRepo.addColumnCheckpoint(job.id, job.attempts, column.id);

		return column.id;
	}

	// The API of the board creates a video conference element with a new card also when the board has no video
	// conference or the user must not manage it. Thus the element is left out here.
	// Each video conference element gets one note: the board has it without the settings of the source, or not at all.
	private fitCardToBoard(
		plannedColumn: PlannedColumn,
		plannedCard: PlannedCard,
		isVideoConferenceAvailable: boolean
	): { card: PlannedCard; notes: BoardImportNote[] } {
		const type = isVideoConferenceAvailable
			? BoardImportNoteType.ELEMENT_SIMPLIFIED
			: BoardImportNoteType.ELEMENT_LEFT_OUT;
		const notes = plannedCard.elements.filter(isVideoConference).map((element): BoardImportNote => {
			return { type, sectionTitle: plannedColumn.title, cardTitle: plannedCard.title, elementType: element.type };
		});
		const elements = plannedCard.elements.filter(
			(element) => isVideoConferenceAvailable || !isVideoConference(element)
		);

		return { card: { ...plannedCard, elements }, notes };
	}

	private async isVideoConferenceAvailable(
		plan: BoardPlan,
		boardId: EntityId,
		existingBoard: BoardResponse | undefined,
		session: BoardImportUserSession
	): Promise<boolean> {
		const hasVideoConference = plan.columns.some((column) =>
			column.cards.some((card) => card.elements.some(isVideoConference))
		);
		if (!hasVideoConference) {
			return false;
		}

		const board =
			existingBoard ?? (await session.call((token) => this.boardsClient.getBoardSkeletonById(token, boardId)));
		const isAvailable =
			board.features.includes(BoardFeature.VIDEOCONFERENCE) && board.allowedOperations?.manageVideoConference === true;

		return isAvailable;
	}

	// The card is created with its empty elements, so each element needs no request to create it.
	private async createCard(
		job: BoardImportJob,
		columnIndex: number,
		columnId: EntityId,
		columnTitle: string,
		plannedCard: PlannedCard,
		notes: BoardImportNote[],
		session: BoardImportUserSession
	): Promise<void> {
		const requiredEmptyElements = plannedCard.elements.map((element) => CONTENT_ELEMENT_TYPES[element.type]);
		const card = await session.call((token) =>
			this.columnClient.createCard(token, columnId, { requiredEmptyElements })
		);
		if (plannedCard.title !== '') {
			await session.call((token) => this.cardClient.updateCardTitle(token, card.id, { title: plannedCard.title }));
		}
		if (plannedCard.color !== undefined) {
			await this.setCardColor(card.id, plannedCard.color, session);
		}

		const cardNotes = [...notes];
		for (const [index, plannedElement] of plannedCard.elements.entries()) {
			const elementId =
				card.elements.at(index)?.id ?? (await this.createElement(card.id, requiredEmptyElements[index], session));

			const isWritten = await this.writeElement(elementId, plannedElement, job.source.type, session);
			if (!isWritten) {
				cardNotes.push({
					type: BoardImportNoteType.ELEMENT_LEFT_OUT,
					sectionTitle: columnTitle,
					cardTitle: plannedCard.title,
					elementType: plannedElement.type,
				});
			}
		}

		await this.boardImportJobRepo.addCardCheckpoint(job.id, job.attempts, columnIndex, card.id, cardNotes);
	}

	// The colour is optional: a card without it is complete. A 401 is not optional, see ADR 0011.
	// A failure that a later attempt can repair stops the attempt.
	private async setCardColor(
		cardId: EntityId,
		color: PlannedCardColor,
		session: BoardImportUserSession
	): Promise<void> {
		const backgroundColor = CARD_COLORS[color];
		try {
			await session.call((token) => this.cardClient.updateCardColor(token, cardId, { backgroundColor }));
		} catch (error) {
			if (!this.isRejectedColor(error)) {
				throw error;
			}
			this.logger.warning('Board import card colour request failed', {
				status: error.response?.status,
				code: error.code,
			});
		}
	}

	private isRejectedColor(error: unknown): error is AxiosError {
		const status: HttpStatus | undefined = isAxiosError(error) ? error.response?.status : undefined;
		const isRejected =
			status !== undefined &&
			status >= HttpStatus.BAD_REQUEST &&
			status < HttpStatus.INTERNAL_SERVER_ERROR &&
			status !== HttpStatus.UNAUTHORIZED &&
			status !== HttpStatus.TOO_MANY_REQUESTS;

		return isRejected;
	}

	private async createElement(
		cardId: EntityId,
		type: ContentElementType,
		session: BoardImportUserSession
	): Promise<EntityId> {
		const element = await session.call((token) => this.cardClient.createCardElement(token, cardId, { type }));

		return element.id;
	}

	// Returns false when the element is left out.
	private async writeElement(
		elementId: EntityId,
		plannedElement: PlannedElement,
		sourceType: string,
		session: BoardImportUserSession
	): Promise<boolean> {
		// The file storage needs the element as the parent of the file, so the file comes after the element.
		if (plannedElement.type === PlannedElementType.FILE) {
			const isTransferred = await this.fileTransferService.transfer(elementId, plannedElement, sourceType, session);
			if (!isTransferred) {
				await session.call((token) => this.cardClient.deleteCardElement(token, elementId));

				return false;
			}
		}

		const data = await this.buildElementData(elementId, plannedElement, session);
		if (data !== undefined) {
			await session.call((token) => this.cardClient.updateCardElement(token, elementId, { data }));
		}

		return true;
	}

	private async buildElementData(
		elementId: EntityId,
		plannedElement: PlannedElement,
		session: BoardImportUserSession
	): Promise<ElementData | undefined> {
		if (plannedElement.type === PlannedElementType.FILE) {
			// A new file element has an empty caption, so an empty caption needs no request.
			if (plannedElement.name === '') {
				return undefined;
			}

			return { type: ContentElementType.FILE, content: { caption: plannedElement.name, alternativeText: '' } };
		}

		if (plannedElement.type === PlannedElementType.VIDEO_CONFERENCE) {
			// A new video conference element has an empty title, so an empty title needs no request.
			if (plannedElement.title === '') {
				return undefined;
			}

			return { type: ContentElementType.VIDEO_CONFERENCE, content: { title: plannedElement.title } };
		}

		if (plannedElement.type === PlannedElementType.LINK) {
			const content = await this.linkPreviewService.buildLinkContent(elementId, plannedElement.url, session);

			return { type: ContentElementType.LINK, content };
		}

		return {
			type: ContentElementType.RICH_TEXT,
			content: { text: plannedElement.html, inputFormat: InputFormat.RICH_TEXT_CK5 },
		};
	}

	private async findOrCreateBoard(
		job: BoardImportJob,
		session: BoardImportUserSession,
		plan: BoardPlan
	): Promise<{ boardId: EntityId; checkpoints: BoardImportCheckpoint[]; board?: BoardResponse }> {
		const { boardId: existingBoardId, checkpoints } = job;
		if (existingBoardId !== undefined) {
			const board = await this.findBoard(existingBoardId, session);
			if (board !== undefined) {
				return { boardId: existingBoardId, checkpoints, board };
			}

			// The user can delete the board between two attempts. Then the job starts again with a new board.
			await this.boardImportJobRepo.resetBoard(job.id, job.attempts);
		}

		const boardId = await this.createBoard(job, session, plan);

		return { boardId, checkpoints: [] };
	}

	private async findBoard(boardId: EntityId, session: BoardImportUserSession): Promise<BoardResponse | undefined> {
		try {
			const board = await session.call((token) => this.boardsClient.getBoardSkeletonById(token, boardId));

			return board;
		} catch (error) {
			if (!this.isNotFound(error)) {
				throw error;
			}

			return undefined;
		}
	}

	private isNotFound(error: unknown): boolean {
		const isNotFound = isAxiosError(error) && error.response?.status === HttpStatus.NOT_FOUND;

		return isNotFound;
	}

	private async createBoard(job: BoardImportJob, session: BoardImportUserSession, plan: BoardPlan): Promise<EntityId> {
		const board = await session.call((token) =>
			this.boardsClient.createBoard(token, {
				title: plan.title,
				parentId: job.target.id,
				parentType: job.target.type,
				layout: BoardLayout.COLUMNS,
			})
		);

		await this.boardImportJobRepo.setBoardId(job.id, job.attempts, board.id);

		return board.id;
	}
}
