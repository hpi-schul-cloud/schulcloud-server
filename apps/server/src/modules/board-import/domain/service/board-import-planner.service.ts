import { Injectable } from '@nestjs/common';
import { sanitizeRichText } from '@shared/controller/transformer';
import { escape } from 'lodash';
import {
	BOARD_PLAN_VERSION,
	type BoardImportNote,
	BoardImportNoteType,
	type BoardPlan,
	type IntermediateBoard,
	type IntermediateCard,
	type IntermediateCoordinates,
	type IntermediateElement,
	IntermediateElementType,
	type IntermediateSection,
	PlannedBoardLayout,
	type PlannedCard,
	type PlannedCardColor,
	type PlannedColumn,
	type PlannedElement,
	PlannedElementType,
} from '../type';
import { toCardColor } from './board-import-card-color';
import { toVisibleColor } from './board-import-color';
import { toSafeLinkUrl } from './board-import-link-url';
import { convertBoardImportText } from './board-import-text-converter';

// The limit of the board API for the title of a board.
export const BOARD_TITLE_MAX_LENGTH = 100;
export const BOARD_TITLE_FALLBACK = 'Import';

const LINE_BREAKS = /\s*[\r\n]+\s*/g;

const MAP_URL = 'https://www.openstreetmap.org/';
const MAP_ZOOM = 16;
const MAX_LATITUDE = 90;
const MAX_LONGITUDE = 180;
// About one metre.
const COORDINATE_DECIMALS = 5;

const H5P_EXTENSION = /\.h5p$/i;
// Other content of a QR code stays text. An address without a protocol is not told apart from a word.
const QR_CODE_ADDRESS = /^(https?:\/\/|mailto:)\S+$/i;

// One note for a card, not one for each text of the card.
const CARD_NOTE_TYPES = new Set([
	BoardImportNoteType.CARD_REFERENCE_SIMPLIFIED,
	BoardImportNoteType.TEXT_MEDIA_LEFT_OUT,
]);

interface NotePlace {
	sectionTitle: string;
	cardTitle: string;
}

// Converts the intermediate model to the board plan. See ADR 0015.
@Injectable()
export class BoardImportPlannerService {
	public plan(board: IntermediateBoard): BoardPlan {
		const notes: BoardImportNote[] = [];
		const title = this.planBoardTitle(board.title, notes);
		if (this.hasText(board.description)) {
			notes.push({ type: BoardImportNoteType.BOARD_DESCRIPTION_LEFT_OUT });
		}
		if (this.hasCard(board, (card) => this.isOnMap(card.coordinates))) {
			notes.push({ type: BoardImportNoteType.MAP_VIEW_LEFT_OUT });
		}
		if (this.hasCard(board, (card) => card.position !== undefined)) {
			notes.push({ type: BoardImportNoteType.FREE_ARRANGEMENT_LEFT_OUT });
		}
		if (this.hasItems(board.connections) || this.hasItems(board.annotations)) {
			notes.push({ type: BoardImportNoteType.CONNECTIONS_LEFT_OUT });
		}
		if (board.layoutNotKnown === true) {
			notes.push({ type: BoardImportNoteType.SOURCE_LAYOUT_NOT_KNOWN });
		}
		if (this.hasCard(board, (card) => card.hasComments === true)) {
			notes.push({ type: BoardImportNoteType.COMMENTS_LEFT_OUT });
		}
		if (this.hasCard(board, (card) => card.hasReactions === true)) {
			notes.push({ type: BoardImportNoteType.REACTIONS_LEFT_OUT });
		}
		const layout = this.planLayout(board);
		const columns = board.sections.map((section) => this.planColumn(section, notes));
		const plan: BoardPlan = { version: BOARD_PLAN_VERSION, title, layout, columns, notes };

		return plan;
	}

	private planBoardTitle(sourceTitle: string, notes: BoardImportNote[]): string {
		// The board API removes all HTML from the title before it checks the length, so the plain text is cut.
		const title = this.toSingleLine(sanitizeRichText(sourceTitle));
		// The board API counts a surrogate pair as one character.
		const characters = Array.from(title);
		const isTooLong = characters.length > BOARD_TITLE_MAX_LENGTH;
		const shortTitle = isTooLong ? characters.slice(0, BOARD_TITLE_MAX_LENGTH).join('').trimEnd() : title;

		// Decoded entities can form a tag again, which the board API removes. It rejects a title that is empty after that.
		if (sanitizeRichText(shortTitle).trim() === '') {
			if (this.hasText(sourceTitle)) {
				notes.push({ type: BoardImportNoteType.BOARD_TITLE_REPLACED });
			}

			return BOARD_TITLE_FALLBACK;
		}

		if (isTooLong) {
			notes.push({ type: BoardImportNoteType.BOARD_TITLE_SHORTENED });
		}

		return shortTitle;
	}

	// A board with one section needs no columns.
	private planLayout(board: IntermediateBoard): PlannedBoardLayout {
		const layout = board.sections.length === 1 ? PlannedBoardLayout.LIST : PlannedBoardLayout.COLUMNS;

		return layout;
	}

	private planColumn(section: IntermediateSection, notes: BoardImportNote[]): PlannedColumn {
		const title = this.toSingleLine(section.title);
		if (this.hasText(section.description)) {
			notes.push({ type: BoardImportNoteType.SECTION_DESCRIPTION_LEFT_OUT, sectionTitle: title });
		}
		if (this.hasAccessRestriction(section)) {
			notes.push({ type: BoardImportNoteType.ACCESS_RESTRICTION_LEFT_OUT, sectionTitle: title });
		}
		const cards = section.cards
			.map((card) => this.planCard(card, title, section.color, notes))
			.filter((card) => card.title !== '' || card.elements.length > 0);
		const column: PlannedColumn = { title, cards };

		return column;
	}

	private planCard(
		card: IntermediateCard,
		sectionTitle: string,
		sectionColor: string | undefined,
		notes: BoardImportNote[]
	): PlannedCard {
		const title = this.toSingleLine(card.title);
		const place: NotePlace = { sectionTitle, cardTitle: title };
		if (this.hasText(card.label)) {
			notes.push({ type: BoardImportNoteType.CARD_LABEL_LEFT_OUT, ...place });
		}
		if (this.hasAccessRestriction(card) || card.contentHidden === true || card.passwordProtected === true) {
			notes.push({ type: BoardImportNoteType.ACCESS_RESTRICTION_LEFT_OUT, ...place });
		}
		const firstNoteOfElements = notes.length;
		const elements = [
			...this.planCoordinates(card.coordinates),
			...card.elements.flatMap((element) => this.planElement(element, place, notes)),
		];
		this.removeRepeatedCardNotes(notes, firstNoteOfElements);
		const plannedCard: PlannedCard = { title, elements };
		const color = this.planCardColor(card.color, sectionColor);
		if (color !== undefined) {
			plannedCard.color = color;
		}
		// A card of the board is always open, and it has only the nearest colour of the colour picker.
		if (color !== undefined || card.collapsed === true) {
			this.addBoardNote(notes, BoardImportNoteType.TEXT_FORMATTING_LOST);
		}

		return plannedCard;
	}

	// A column of the board has no colour. Thus a card without a colour of its own gets the colour of its section.
	// The colour of a card does not show the colour of the section through it: a source draws the card on the
	// background of the board.
	private planCardColor(cardColor: string | undefined, sectionColor: string | undefined): PlannedCardColor | undefined {
		const ownColor = toVisibleColor(cardColor);
		const visibleColor = ownColor ?? toVisibleColor(sectionColor);
		const plannedColor = visibleColor === undefined ? undefined : toCardColor(visibleColor);

		return plannedColor;
	}

	private planElement(element: IntermediateElement, place: NotePlace, notes: BoardImportNote[]): PlannedElement[] {
		if (element.type === IntermediateElementType.TEXT) {
			if (element.readAloud === true) {
				this.addBoardNote(notes, BoardImportNoteType.TEXT_FORMATTING_LOST);
			}

			return this.planText(element.html, place, notes);
		}

		if (element.type === IntermediateElementType.QR_CODE) {
			return this.planQrCode(element.content, place, notes);
		}

		if (element.type === IntermediateElementType.VIDEO_CONFERENCE) {
			// The board API removes HTML from the title of a card, but not from the title of a video conference element.
			const title = sanitizeRichText(place.cardTitle);

			return [{ type: PlannedElementType.VIDEO_CONFERENCE, title }];
		}

		if (element.type === IntermediateElementType.FILE && element.url !== undefined) {
			const { url, mimeType, sizeInBytes } = element;
			const name = this.toSingleLine(element.name);
			const caption = this.toOptionalSingleLine(element.caption);
			const alternativeText = this.toOptionalSingleLine(element.alternativeText);
			const isH5p = this.isH5pFile(name, url);
			const file: PlannedElement = {
				type: PlannedElementType.FILE,
				url,
				name,
				...(mimeType !== undefined && { mimeType }),
				...(sizeInBytes !== undefined && { sizeInBytes }),
				...(caption !== undefined && { caption }),
				...(alternativeText !== undefined && { alternativeText }),
				...(isH5p && { isH5p }),
			};

			return [file];
		}

		// The board has no element for a place. The name of the place stays as text, with a link to a search for it
		// on OpenStreetMap.
		if (element.type === IntermediateElementType.LOCATION && this.hasText(element.name)) {
			const name = this.toSingleLine(element.name);
			const url = `${MAP_URL}search?query=${encodeURIComponent(name)}`;
			const { html } = convertBoardImportText(`<p>📍 <a href="${url}">${escape(name)}</a></p>`);
			const text: PlannedElement = { type: PlannedElementType.TEXT, html };
			notes.push({ type: BoardImportNoteType.ELEMENT_SIMPLIFIED, ...place, elementType: element.type });

			return [text];
		}

		// The switches of the instance for the link element and for the collaborative text editor are not checked. The
		// client shows no element of a type that is off.
		if (element.type === IntermediateElementType.COLLABORATIVE_TEXT) {
			// The exporter loads the text. It also writes the link and the note when the editor does not get the text.
			const url = element.url === undefined ? undefined : toSafeLinkUrl(element.url);
			if (url !== undefined && element.textUrl !== undefined) {
				const editor: PlannedElement = {
					type: PlannedElementType.COLLABORATIVE_TEXT_EDITOR,
					source: { url, textUrl: element.textUrl },
				};

				return [editor];
			}

			// The editor stays empty. A link to the text in the source comes before it, so the user can copy the text.
			notes.push({ type: BoardImportNoteType.ELEMENT_SIMPLIFIED, ...place, elementType: element.type });

			return [...this.planLink(element.url), { type: PlannedElementType.COLLABORATIVE_TEXT_EDITOR }];
		}

		if (element.type === IntermediateElementType.LINK) {
			const link = this.planLink(element.url);
			if (link.length > 0) {
				if (element.embedded === true) {
					this.addBoardNote(notes, BoardImportNoteType.TEXT_FORMATTING_LOST);
				}

				return link;
			}
		}

		const isNotSupported = element.type === IntermediateElementType.NOT_SUPPORTED;
		const text = isNotSupported && element.html !== undefined ? this.planText(element.html, place, notes) : [];
		notes.push({
			type: text.length > 0 ? BoardImportNoteType.ELEMENT_SIMPLIFIED : BoardImportNoteType.ELEMENT_LEFT_OUT,
			...place,
			elementType: element.type,
			...(isNotSupported && { elementKind: element.kind }),
		});

		return text;
	}

	private planLink(sourceUrl: string | undefined): PlannedElement[] {
		const url = sourceUrl === undefined ? undefined : toSafeLinkUrl(sourceUrl);
		const elements: PlannedElement[] = url === undefined ? [] : [{ type: PlannedElementType.LINK, url }];

		return elements;
	}

	// The board cannot draw a QR code. A reader of a projected board can scan a code, but cannot easily copy a link,
	// so the card gets a note.
	private planQrCode(sourceContent: string, place: NotePlace, notes: BoardImportNote[]): PlannedElement[] {
		const content = sourceContent.trim();
		const elements = QR_CODE_ADDRESS.test(content)
			? this.planLink(content)
			: this.planText(`<p>${escape(content)}</p>`, place, notes);
		if (elements.length > 0) {
			notes.push({ type: BoardImportNoteType.QR_CODE_SIMPLIFIED, ...place });
		}

		return elements;
	}

	// The board has no map. The text shows where the card was on the map of the source, as a link to that place on
	// OpenStreetMap. It has no word, so it needs no translation.
	private planCoordinates(coordinates: IntermediateCoordinates | undefined): PlannedElement[] {
		if (!this.isOnMap(coordinates)) {
			return [];
		}

		const latitude = this.roundCoordinate(coordinates.latitude);
		const longitude = this.roundCoordinate(coordinates.longitude);
		const url = `${MAP_URL}?mlat=${latitude}&amp;mlon=${longitude}#map=${MAP_ZOOM}/${latitude}/${longitude}`;
		const { html } = convertBoardImportText(`<p>📍 <a href="${url}">${latitude}, ${longitude}</a></p>`);

		return [{ type: PlannedElementType.TEXT, html }];
	}

	private hasCard(board: IntermediateBoard, isMatch: (card: IntermediateCard) => boolean): boolean {
		const hasCard = board.sections.some((section) => section.cards.some((card) => isMatch(card)));

		return hasCard;
	}

	private isOnMap(coordinates: IntermediateCoordinates | undefined): coordinates is IntermediateCoordinates {
		const isOnMap =
			coordinates !== undefined &&
			this.isCoordinateInRange(coordinates.latitude, MAX_LATITUDE) &&
			this.isCoordinateInRange(coordinates.longitude, MAX_LONGITUDE);

		return isOnMap;
	}

	private isCoordinateInRange(value: number, maxValue: number): boolean {
		const isInRange = Number.isFinite(value) && Math.abs(value) <= maxValue;

		return isInRange;
	}

	// The text of the number has no exponent, and -0 becomes 0.
	private roundCoordinate(value: number): string {
		const rounded = String(Number(value.toFixed(COORDINATE_DECIMALS)));

		return rounded;
	}

	// The name can be a caption of the source without the extension of the file.
	private isH5pFile(name: string, url: string): boolean {
		const path = URL.canParse(url) ? new URL(url).pathname : '';
		const isH5pFile = H5P_EXTENSION.test(name) || H5P_EXTENSION.test(path);

		return isH5pFile;
	}

	private planText(sourceHtml: string, place: NotePlace, notes: BoardImportNote[]): PlannedElement[] {
		const text = convertBoardImportText(sourceHtml);
		if (text.hasLostFormatting) {
			this.addBoardNote(notes, BoardImportNoteType.TEXT_FORMATTING_LOST);
		}
		// A teacher must know that the board shows the solutions of the source to all readers.
		if (text.hasHiddenContent) {
			this.addBoardNote(notes, BoardImportNoteType.HIDDEN_CONTENT_VISIBLE);
		}
		if (text.hasInternalLink) {
			notes.push({ type: BoardImportNoteType.CARD_REFERENCE_SIMPLIFIED, ...place });
		}
		if (text.hasMedia) {
			notes.push({ type: BoardImportNoteType.TEXT_MEDIA_LEFT_OUT, ...place });
		}
		const elements: PlannedElement[] = text.html === '' ? [] : [{ type: PlannedElementType.TEXT, html: text.html }];

		return elements;
	}

	private addBoardNote(notes: BoardImportNote[], type: BoardImportNoteType): void {
		if (!notes.some((note) => note.type === type)) {
			notes.push({ type });
		}
	}

	private removeRepeatedCardNotes(notes: BoardImportNote[], firstNoteOfCard: number): void {
		const typesOfCard = new Set<BoardImportNoteType>();
		const notesOfCard = notes.splice(firstNoteOfCard).filter((note) => {
			const isRepeated = CARD_NOTE_TYPES.has(note.type) && typesOfCard.has(note.type);
			typesOfCard.add(note.type);

			return !isRepeated;
		});
		notes.push(...notesOfCard);
	}

	// The board shows each column and card to all readers. A teacher must check the content that the source did not
	// show to all readers before the board is published.
	private hasAccessRestriction(sectionOrCard: IntermediateSection | IntermediateCard): boolean {
		const hasAccessRestriction =
			sectionOrCard.hidden === true ||
			this.hasText(sectionOrCard.visibleFrom) ||
			this.hasText(sectionOrCard.visibleUntil);

		return hasAccessRestriction;
	}

	private hasItems(list: unknown[] | undefined): boolean {
		const hasItems = list !== undefined && list.length > 0;

		return hasItems;
	}

	private hasText(text: string | undefined): boolean {
		const hasText = text !== undefined && text.trim() !== '';

		return hasText;
	}

	private toOptionalSingleLine(text: string | undefined): string | undefined {
		const singleLine = text === undefined ? '' : this.toSingleLine(text);
		const optionalSingleLine = singleLine === '' ? undefined : singleLine;

		return optionalSingleLine;
	}

	private toSingleLine(text: string): string {
		const singleLine = text.replace(LINE_BREAKS, ' ').trim();

		return singleLine;
	}
}
