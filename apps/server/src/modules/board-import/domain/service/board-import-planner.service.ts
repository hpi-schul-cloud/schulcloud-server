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
import { parseCssColor, type RgbColor } from './board-import-color';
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
// The FWU gave this wording. The text is content of the card, so it has one language for all readers.
export const H5P_NOTICE_HTML =
	'<p>Dieser interaktive Inhalt konnte nicht migriert werden. Die Originaldatei steht als Anhang zur Verfügung.</p>';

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
		if (this.hasCardOnMap(board)) {
			notes.push({ type: BoardImportNoteType.MAP_VIEW_LEFT_OUT });
		}
		if (this.hasCardWithPosition(board)) {
			notes.push({ type: BoardImportNoteType.FREE_ARRANGEMENT_LEFT_OUT });
		}
		if (board.connections !== undefined && board.connections.length > 0) {
			notes.push({ type: BoardImportNoteType.CONNECTIONS_LEFT_OUT });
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
		const elements = [
			...this.planCoordinates(card.coordinates),
			...card.elements.flatMap((element) => this.planElement(element, place, notes)),
		];
		const plannedCard: PlannedCard = { title, elements };
		const color = this.planCardColor(card.color, sectionColor);
		if (color !== undefined) {
			plannedCard.color = color;
		}

		return plannedCard;
	}

	// A column of the board has no colour. Thus a card without a colour of its own gets the colour of its section.
	// The colour of a card does not show the colour of the section through it: a source draws the card on the
	// background of the board.
	private planCardColor(cardColor: string | undefined, sectionColor: string | undefined): PlannedCardColor | undefined {
		const ownColor = this.toVisibleColor(cardColor);
		const visibleColor = ownColor ?? this.toVisibleColor(sectionColor);
		const plannedColor = visibleColor === undefined ? undefined : toCardColor(visibleColor);

		return plannedColor;
	}

	// Gives undefined for a missing colour, an unreadable colour and a colour that is fully transparent.
	private toVisibleColor(sourceColor: string | undefined): RgbColor | undefined {
		const color = sourceColor === undefined ? undefined : parseCssColor(sourceColor);
		const visibleColor = color === undefined || color.alpha === 0 ? undefined : color;

		return visibleColor;
	}

	private planElement(element: IntermediateElement, place: NotePlace, notes: BoardImportNote[]): PlannedElement[] {
		if (element.type === IntermediateElementType.TEXT) {
			return this.planText(element.html, notes);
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
			// The board gets no H5P element that can run. The exporter writes the import note, because it knows if the
			// board has the file.
			const elements: PlannedElement[] = isH5p
				? [{ type: PlannedElementType.TEXT, html: H5P_NOTICE_HTML, isAboutNextElement: true }, file]
				: [file];

			return elements;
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
			// The editor of the board starts empty, because the board API cannot set its text. A link to the text in
			// the source comes after it, so the user can copy the text.
			notes.push({ type: BoardImportNoteType.ELEMENT_SIMPLIFIED, ...place, elementType: element.type });

			return [{ type: PlannedElementType.COLLABORATIVE_TEXT_EDITOR }, ...this.planLink(element.url)];
		}

		const link = element.type === IntermediateElementType.LINK ? this.planLink(element.url) : [];
		if (link.length > 0) {
			return link;
		}

		const isNotSupported = element.type === IntermediateElementType.NOT_SUPPORTED;
		const text = isNotSupported && element.html !== undefined ? this.planText(element.html, notes) : [];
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

	private hasCardOnMap(board: IntermediateBoard): boolean {
		const hasCardOnMap = board.sections.some((section) => section.cards.some((card) => this.isOnMap(card.coordinates)));

		return hasCardOnMap;
	}

	private hasCardWithPosition(board: IntermediateBoard): boolean {
		const hasCardWithPosition = board.sections.some((section) =>
			section.cards.some((card) => card.position !== undefined)
		);

		return hasCardWithPosition;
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

	private planText(sourceHtml: string, notes: BoardImportNote[]): PlannedElement[] {
		const { html, hasLostFormatting } = convertBoardImportText(sourceHtml);
		if (hasLostFormatting && !notes.some((note) => note.type === BoardImportNoteType.TEXT_FORMATTING_LOST)) {
			notes.push({ type: BoardImportNoteType.TEXT_FORMATTING_LOST });
		}
		const elements: PlannedElement[] = html === '' ? [] : [{ type: PlannedElementType.TEXT, html }];

		return elements;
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
