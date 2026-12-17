import {
	BoardFeature,
	BoardLayout,
	type BoardResponse,
	BoardsClientAdapter,
	CardClientAdapter,
	type CardResponseElementsInner,
	type CollaborativeTextEditorElementContentBody,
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
	BoardImportFileTransferFailure,
	type BoardImportNote,
	BoardImportNoteType,
	type BoardImportOpenCard,
	type BoardPlan,
	H5P_ELEMENT_KIND,
	IntermediateElementType,
	PlannedBoardLayout,
	type PlannedCard,
	PlannedCardColor,
	type PlannedColumn,
	type PlannedElement,
	PlannedElementType,
	type PlannedFileElement,
} from '../type';
import { BoardImportFileTransferService } from './board-import-file-transfer.service';
import { BoardImportH5pImportService } from './board-import-h5p-import.service';
import { BoardImportLinkPreviewService } from './board-import-link-preview.service';
import { toSafeLinkUrl } from './board-import-link-url';
import { type BoardImportUserSession } from './board-import-user-session';

const CONTENT_ELEMENT_TYPES: Record<PlannedElementType, ContentElementType> = {
	[PlannedElementType.TEXT]: ContentElementType.RICH_TEXT,
	[PlannedElementType.LINK]: ContentElementType.LINK,
	[PlannedElementType.VIDEO_CONFERENCE]: ContentElementType.VIDEO_CONFERENCE,
	[PlannedElementType.FILE]: ContentElementType.FILE,
	[PlannedElementType.COLLABORATIVE_TEXT_EDITOR]: ContentElementType.COLLABORATIVE_TEXT_EDITOR,
};

type ElementData =
	FileElementContentBody | LinkElementContentBody | RichTextElementContentBody | VideoConferenceElementContentBody;

const isVideoConference = (element: PlannedElement): boolean => element.type === PlannedElementType.VIDEO_CONFERENCE;

const hasTextOfSource = (element: PlannedElement): boolean =>
	element.type === PlannedElementType.COLLABORATIVE_TEXT_EDITOR && element.source !== undefined;

// A file element gets its file, a link element gets its preview image, and a collaborative text editor gets its text.
// A second write of such an element is refused or leaves a second file.
const isWrittenOnlyOnce = (element: PlannedElement): boolean =>
	element.type === PlannedElementType.FILE || element.type === PlannedElementType.LINK || hasTextOfSource(element);

// A note has the name of the element in the source, like the notes of the planner.
const toNoteElementType = (type: PlannedElementType): string =>
	type === PlannedElementType.COLLABORATIVE_TEXT_EDITOR ? IntermediateElementType.COLLABORATIVE_TEXT : type;

const isH5pFile = (element: PlannedElement): element is PlannedFileElement =>
	element.type === PlannedElementType.FILE && element.isH5p === true;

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

interface H5pElementPlace {
	columnIndex: number;
	openCard: BoardImportOpenCard;
	elementIndex: number;
	fileElementId: EntityId;
}

// Creates the board of a board plan through the API of the board, and continues it from the checkpoints of the job.
// See ADR 0015, ADR 0016, ADR 0018, ADR 0019, ADR 0021, ADR 0022, ADR 0023, ADR 0026 and ADR 0029.
@Injectable()
export class BoardImportExporterService {
	constructor(
		@Inject(BOARD_IMPORT_JOB_REPO) private readonly boardImportJobRepo: BoardImportJobRepo,
		private readonly boardsClient: BoardsClientAdapter,
		private readonly columnClient: ColumnClientAdapter,
		private readonly cardClient: CardClientAdapter,
		private readonly linkPreviewService: BoardImportLinkPreviewService,
		private readonly fileTransferService: BoardImportFileTransferService,
		private readonly h5pImportService: BoardImportH5pImportService,
		private readonly logger: Logger
	) {}

	public async export(job: BoardImportJob, session: BoardImportUserSession, plan: BoardPlan): Promise<void> {
		const { boardId, checkpoints, board } = await this.findOrCreateBoard(job, session, plan);
		const isVideoConferenceAvailable = await this.isVideoConferenceAvailable(plan, boardId, board, session);

		for (const [columnIndex, plannedColumn] of plan.columns.entries()) {
			const checkpoint = checkpoints.at(columnIndex);
			const columnId = checkpoint?.columnId ?? (await this.createColumn(job, boardId, plannedColumn, session));
			const closedCardCount = checkpoint?.cardIds.length ?? 0;

			for (const [position, plannedCard] of plannedColumn.cards.slice(closedCardCount).entries()) {
				const storedCard = position === 0 ? checkpoint?.openCard : undefined;
				const openCard =
					storedCard ??
					(await this.createCard(
						job,
						columnIndex,
						columnId,
						plannedColumn,
						plannedCard,
						isVideoConferenceAvailable,
						session
					));

				await this.writeCard(job, columnIndex, plannedColumn, plannedCard, openCard, storedCard !== undefined, session);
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

	// Each video conference element gets one note: the board has it without the settings of the source, or not at all.
	private buildVideoConferenceNotes(
		plannedColumn: PlannedColumn,
		plannedCard: PlannedCard,
		isVideoConferenceAvailable: boolean
	): BoardImportNote[] {
		const type = isVideoConferenceAvailable
			? BoardImportNoteType.ELEMENT_SIMPLIFIED
			: BoardImportNoteType.ELEMENT_LEFT_OUT;
		const notes = plannedCard.elements.filter(isVideoConference).map((element): BoardImportNote => {
			return { type, sectionTitle: plannedColumn.title, cardTitle: plannedCard.title, elementType: element.type };
		});

		return notes;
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
	// The API of the board creates a video conference element with a new card also when the board has no video
	// conference or the user must not manage it. Thus the element is left out here.
	private async createCard(
		job: BoardImportJob,
		columnIndex: number,
		columnId: EntityId,
		plannedColumn: PlannedColumn,
		plannedCard: PlannedCard,
		isVideoConferenceAvailable: boolean,
		session: BoardImportUserSession
	): Promise<BoardImportOpenCard> {
		const elementTypes = plannedCard.elements.map((element) =>
			isVideoConferenceAvailable || !isVideoConference(element) ? CONTENT_ELEMENT_TYPES[element.type] : undefined
		);
		const requiredEmptyElements = elementTypes.filter((type) => type !== undefined);
		const card = await session.call((token) =>
			this.columnClient.createCard(token, columnId, { requiredEmptyElements })
		);

		const createdElementIds = card.elements.map((element) => element.id);
		const elementIds: (EntityId | undefined)[] = [];
		for (const type of elementTypes) {
			const elementId = type && (createdElementIds.shift() ?? (await this.createElement(card.id, type, session)));
			elementIds.push(elementId);
		}

		const notes = this.buildVideoConferenceNotes(plannedColumn, plannedCard, isVideoConferenceAvailable);
		const openCard: BoardImportOpenCard = { cardId: card.id, elementIds, writtenElements: 0 };
		await this.boardImportJobRepo.setOpenCard(job.id, job.attempts, columnIndex, openCard, notes);

		return openCard;
	}

	// A card that an attempt before left open continues after its last stored element. Title, colour, text and
	// video conference can be written two times without harm, and a collaborative text editor without a text of the
	// source is not written. So only the other elements are stored. See ADR 0021.
	private async writeCard(
		job: BoardImportJob,
		columnIndex: number,
		plannedColumn: PlannedColumn,
		plannedCard: PlannedCard,
		openCard: BoardImportOpenCard,
		isContinued: boolean,
		session: BoardImportUserSession
	): Promise<void> {
		const { cardId } = openCard;
		await this.writeCardTitleAndColor(cardId, plannedCard, session);

		for (const [index, plannedElement] of plannedCard.elements.entries()) {
			const elementId = openCard.elementIds.at(index);
			if (index < openCard.writtenElements || elementId === undefined) {
				continue;
			}

			const h5pPlace: H5pElementPlace = { columnIndex, openCard, elementIndex: index, fileElementId: elementId };
			const isH5pContent =
				isH5pFile(plannedElement) && (await this.writeH5pElement(job, h5pPlace, plannedElement, isContinued, session));
			const noteType = isH5pContent
				? undefined
				: await this.writeElement(job, openCard, elementId, plannedElement, isContinued, session);
			if (!isWrittenOnlyOnce(plannedElement)) {
				continue;
			}

			const notes = this.buildElementNotes(plannedColumn, plannedCard, plannedElement, noteType, isH5pContent);
			await this.boardImportJobRepo.setWrittenElements(job.id, job.attempts, columnIndex, index + 1, notes);
			// The note is stored first. Thus a new attempt does not need the element that is deleted here.
			if ((noteType || isH5pContent) && plannedElement.type === PlannedElementType.FILE) {
				await session.call((token) => this.cardClient.deleteCardElement(token, elementId));
			}
		}

		await this.boardImportJobRepo.closeOpenCard(job.id, job.attempts, columnIndex, cardId);
	}

	private async writeCardTitleAndColor(
		cardId: EntityId,
		plannedCard: PlannedCard,
		session: BoardImportUserSession
	): Promise<void> {
		if (plannedCard.title !== '') {
			await session.call((token) => this.cardClient.updateCardTitle(token, cardId, { title: plannedCard.title }));
		}
		if (plannedCard.color !== undefined) {
			await this.setCardColor(cardId, plannedCard.color, session);
		}
	}

	// An H5P file that the board has as a file is only a file there, see ADR 0026.
	private buildElementNotes(
		plannedColumn: PlannedColumn,
		plannedCard: PlannedCard,
		plannedElement: PlannedElement,
		noteType: BoardImportNoteType | undefined,
		isH5pContent: boolean
	): BoardImportNote[] {
		const isH5p = isH5pFile(plannedElement) && !isH5pContent;
		const storedNoteType = noteType ?? (isH5p ? BoardImportNoteType.ELEMENT_SIMPLIFIED : undefined);
		const notes: BoardImportNote[] = storedNoteType
			? [
					{
						type: storedNoteType,
						sectionTitle: plannedColumn.title,
						cardTitle: plannedCard.title,
						elementType: toNoteElementType(plannedElement.type),
						...(isH5p && { elementKind: H5P_ELEMENT_KIND }),
					},
				]
			: [];

		return notes;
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
		session: BoardImportUserSession,
		toPosition?: number
	): Promise<EntityId> {
		const element = await session.call((token) =>
			this.cardClient.createCardElement(token, cardId, { type, toPosition })
		);

		return element.id;
	}

	// Puts an H5P element with the content of an H5P file before the file element. Resolves with true when the card
	// has that H5P element, so the card must not keep the file element. Resolves with false when the H5P file must
	// stay a file. The card then has no H5P element for it. See ADR 0029.
	private async writeH5pElement(
		job: BoardImportJob,
		place: H5pElementPlace,
		file: PlannedFileElement,
		isContinued: boolean,
		session: BoardImportUserSession
	): Promise<boolean> {
		const { openCard, elementIndex, fileElementId } = place;
		// An attempt before can stop after it created the H5P element or a link for the file.
		const elementBefore = isContinued ? await this.findElementBefore(openCard, fileElementId, session) : undefined;
		const hasContent = elementBefore !== undefined && this.hasH5pContent(elementBefore);
		// When the file element of an H5P file before this one is deleted, the H5P element with the content of that
		// file is directly before this file element. Thus only the stored H5P element of this file counts as its own.
		const isOwnH5p =
			elementBefore?.type === ContentElementType.H5P &&
			(!hasContent || this.isStoredH5pElement(openCard, elementIndex, elementBefore.id));
		const h5pFromBefore = isOwnH5p ? elementBefore : undefined;
		if (h5pFromBefore !== undefined && hasContent) {
			return true;
		}
		// The limits can stop a new attempt that an attempt before did not stop.
		if (!this.h5pImportService.canImport(job, file, session)) {
			if (h5pFromBefore !== undefined) {
				await session.call((token) => this.cardClient.deleteCardElement(token, h5pFromBefore.id));
			}

			return false;
		}
		// The link would not be next to the file element anymore, so a later attempt could not find it.
		if (elementBefore !== undefined && this.isLinkTo(elementBefore, file.url)) {
			await session.call((token) => this.cardClient.deleteCardElement(token, elementBefore.id));
		}

		const h5pElementId =
			h5pFromBefore?.id ??
			(await this.createElementBefore(openCard.cardId, fileElementId, ContentElementType.H5P, session));
		await this.storeH5pElement(job, place, h5pElementId);
		const contentId = await this.h5pImportService.import(job, h5pElementId, file, session);
		if (contentId === undefined) {
			await session.call((token) => this.cardClient.deleteCardElement(token, h5pElementId));

			return false;
		}

		const data = { type: ContentElementType.H5P, content: { contentId } };
		await session.call((token) => this.cardClient.updateCardElement(token, h5pElementId, { data }));

		return true;
	}

	private async storeH5pElement(job: BoardImportJob, place: H5pElementPlace, elementId: EntityId): Promise<void> {
		const { columnIndex, openCard, elementIndex } = place;
		if (!this.isStoredH5pElement(openCard, elementIndex, elementId)) {
			await this.boardImportJobRepo.setOpenCardH5pElement(job.id, job.attempts, columnIndex, {
				elementIndex,
				elementId,
			});
		}
	}

	private isStoredH5pElement(openCard: BoardImportOpenCard, elementIndex: number, elementId: EntityId): boolean {
		const isStored = openCard.h5pElement?.elementIndex === elementIndex && openCard.h5pElement.elementId === elementId;

		return isStored;
	}

	private hasH5pContent(element: CardResponseElementsInner): boolean {
		const hasContent =
			element.type === ContentElementType.H5P && 'contentId' in element.content && !!element.content.contentId;

		return hasContent;
	}

	// Resolves with the type of the note when the board does not get the content of the element. The card must then
	// not keep a file element.
	private async writeElement(
		job: BoardImportJob,
		openCard: BoardImportOpenCard,
		elementId: EntityId,
		plannedElement: PlannedElement,
		isContinued: boolean,
		session: BoardImportUserSession
	): Promise<BoardImportNoteType | undefined> {
		let fileTitle: string | undefined;
		// The file storage needs the element as the parent of the file, so the file comes after the element.
		if (plannedElement.type === PlannedElementType.FILE) {
			// A card that continues can have the file already.
			const { failure: transferFailure, title } = isContinued
				? await this.fileTransferService.transferIfMissing(job, elementId, plannedElement, session)
				: await this.fileTransferService.transfer(job, elementId, plannedElement, session);
			fileTitle = title;
			const linkFromBefore = isContinued
				? await this.findLinkFromBefore(openCard, elementId, plannedElement.url, session)
				: undefined;
			if (transferFailure !== undefined) {
				this.logger.warning('Board import file not transferred', { jobId: job.id, transferFailure });
				const noteType = await this.replaceFileByLink(
					openCard.cardId,
					elementId,
					plannedElement,
					transferFailure,
					linkFromBefore,
					session
				);

				return noteType;
			}
			if (linkFromBefore !== undefined) {
				await session.call((token) => this.cardClient.deleteCardElement(token, linkFromBefore));
			}
		}

		if (plannedElement.type === PlannedElementType.COLLABORATIVE_TEXT_EDITOR && plannedElement.source !== undefined) {
			const { source } = plannedElement;
			const noteType = await this.writeTextOfSource(job, openCard, elementId, source, isContinued, session);

			return noteType;
		}

		const data = await this.buildElementData(elementId, plannedElement, fileTitle, session);
		if (data !== undefined) {
			await session.call((token) => this.cardClient.updateCardElement(token, elementId, { data }));
		}

		return undefined;
	}

	// The editor gets the text of the source. When it does not, a link to the text in the source comes before it, so
	// the user can copy the text. The editor then stays empty, unless an attempt before set the text. See ADR 0023.
	private async writeTextOfSource(
		job: BoardImportJob,
		openCard: BoardImportOpenCard,
		editorElementId: EntityId,
		source: { url: string; textUrl: string },
		isContinued: boolean,
		session: BoardImportUserSession
	): Promise<BoardImportNoteType | undefined> {
		// A link from an attempt before shows that the text was not transferred.
		const linkFromBefore = isContinued
			? await this.findLinkFromBefore(openCard, editorElementId, source.url, session)
			: undefined;
		if (linkFromBefore === undefined) {
			// The board refuses the text when the editor has a pad already.
			const transferFailure = await this.fileTransferService.transferText(job, source.textUrl, session, (html) =>
				this.setEditorText(editorElementId, html, session)
			);
			if (transferFailure === undefined) {
				return undefined;
			}
			this.logger.warning('Board import text not transferred', { jobId: job.id, transferFailure });
		}

		const linkElementId =
			linkFromBefore ??
			(await this.createElementBefore(openCard.cardId, editorElementId, ContentElementType.LINK, session));
		await this.writeLinkToSource(linkElementId, source.url, '', session);

		return BoardImportNoteType.ELEMENT_SIMPLIFIED;
	}

	private async setEditorText(editorElementId: EntityId, html: string, session: BoardImportUserSession): Promise<void> {
		const data: CollaborativeTextEditorElementContentBody = {
			type: ContentElementType.COLLABORATIVE_TEXT_EDITOR,
			content: { html },
		};
		await session.call((token) => this.cardClient.updateCardElement(token, editorElementId, { data }));
	}

	// Puts a link to the file in the source at the place of the file element. See ADR 0022.
	// The address of a file that the source did not give is broken, so that file gets no link.
	private async replaceFileByLink(
		cardId: EntityId,
		fileElementId: EntityId,
		file: PlannedFileElement,
		transferFailure: BoardImportFileTransferFailure,
		linkFromBefore: EntityId | undefined,
		session: BoardImportUserSession
	): Promise<BoardImportNoteType> {
		const url = transferFailure === BoardImportFileTransferFailure.NOT_AVAILABLE ? undefined : toSafeLinkUrl(file.url);
		if (url === undefined) {
			if (linkFromBefore !== undefined) {
				await session.call((token) => this.cardClient.deleteCardElement(token, linkFromBefore));
			}

			return BoardImportNoteType.ELEMENT_LEFT_OUT;
		}

		const linkElementId =
			linkFromBefore ?? (await this.createElementBefore(cardId, fileElementId, ContentElementType.LINK, session));

		await this.writeLinkToSource(linkElementId, url, file.caption ?? file.name, session);

		return BoardImportNoteType.FILE_REPLACED_BY_LINK;
	}

	// No preview: its request would go to a source that can be slow, for each content that is not transferred.
	private async writeLinkToSource(
		linkElementId: EntityId,
		url: string,
		title: string,
		session: BoardImportUserSession
	): Promise<void> {
		const content = { url, title, description: '', imageUrl: '', originalImageUrl: '' };
		const data: LinkElementContentBody = { type: ContentElementType.LINK, content };
		await session.call((token) => this.cardClient.updateCardElement(token, linkElementId, { data }));
	}

	private async createElementBefore(
		cardId: EntityId,
		elementId: EntityId,
		type: ContentElementType,
		session: BoardImportUserSession
	): Promise<EntityId> {
		// The card can have fewer elements than the plan, so the position comes from the card.
		const elements = await this.getCardElements(cardId, session);
		const index = elements.findIndex((element) => element.id === elementId);
		const toPosition = index === -1 ? undefined : index;
		const newElementId = await this.createElement(cardId, type, session, toPosition);

		return newElementId;
	}

	// An attempt before can stop after it created the link and before it stored the note. The link is not in the plan
	// and is empty or has the address of the content in the source.
	private async findLinkFromBefore(
		openCard: BoardImportOpenCard,
		elementId: EntityId,
		sourceUrl: string,
		session: BoardImportUserSession
	): Promise<EntityId | undefined> {
		const elementBefore = await this.findElementBefore(openCard, elementId, session);
		const linkFromBefore =
			elementBefore !== undefined && this.isLinkTo(elementBefore, sourceUrl) ? elementBefore.id : undefined;

		return linkFromBefore;
	}

	private isLinkTo(element: CardResponseElementsInner, sourceUrl: string): boolean {
		const linkUrl =
			element.type === ContentElementType.LINK && 'url' in element.content ? element.content.url : undefined;
		const isLinkTo = linkUrl === '' || (linkUrl !== undefined && linkUrl === toSafeLinkUrl(sourceUrl));

		return isLinkTo;
	}

	// Gives the element directly before an element of the plan, if the plan does not have it.
	private async findElementBefore(
		openCard: BoardImportOpenCard,
		elementId: EntityId,
		session: BoardImportUserSession
	): Promise<CardResponseElementsInner | undefined> {
		const elements = await this.getCardElements(openCard.cardId, session);
		const index = elements.findIndex((element) => element.id === elementId);
		const elementBefore = index > 0 ? elements.at(index - 1) : undefined;
		const isOutsidePlan = elementBefore !== undefined && !openCard.elementIds.includes(elementBefore.id);
		const extraElement = isOutsidePlan ? elementBefore : undefined;

		return extraElement;
	}

	private async getCardElements(
		cardId: EntityId,
		session: BoardImportUserSession
	): Promise<CardResponseElementsInner[]> {
		const cards = await session.call((token) => this.cardClient.getAllBoardCardsByIds(token, [cardId]));
		const elements = cards.data.at(0)?.elements ?? [];

		return elements;
	}

	private async buildElementData(
		elementId: EntityId,
		plannedElement: PlannedElement,
		fileTitle: string | undefined,
		session: BoardImportUserSession
	): Promise<ElementData | undefined> {
		if (plannedElement.type === PlannedElementType.FILE) {
			const caption = plannedElement.caption ?? fileTitle ?? plannedElement.name;
			const alternativeText = plannedElement.alternativeText ?? '';
			// A new file element has an empty caption and an empty alternative text, so empty values need no request.
			if (caption === '' && alternativeText === '') {
				return undefined;
			}

			return { type: ContentElementType.FILE, content: { caption, alternativeText } };
		}

		if (plannedElement.type === PlannedElementType.VIDEO_CONFERENCE) {
			// A new video conference element has an empty title, so an empty title needs no request.
			if (plannedElement.title === '') {
				return undefined;
			}

			return { type: ContentElementType.VIDEO_CONFERENCE, content: { title: plannedElement.title } };
		}

		// An editor without a text of the source stays empty.
		if (plannedElement.type === PlannedElementType.COLLABORATIVE_TEXT_EDITOR) {
			return undefined;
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
		const layout = plan.layout === PlannedBoardLayout.LIST ? BoardLayout.LIST : BoardLayout.COLUMNS;
		const board = await session.call((token) =>
			this.boardsClient.createBoard(token, {
				title: plan.title,
				parentId: job.target.id,
				parentType: job.target.type,
				layout,
			})
		);

		await this.boardImportJobRepo.setBoardId(job.id, job.attempts, board.id);

		return board.id;
	}
}
