import { Injectable } from '@nestjs/common';
import { sanitizeRichText } from '@shared/controller/transformer';
import {
	BOARD_PLAN_VERSION,
	type BoardImportNote,
	BoardImportNoteType,
	type BoardPlan,
	type IntermediateBoard,
	type IntermediateCard,
	type IntermediateElement,
	IntermediateElementType,
	type IntermediateSection,
	type PlannedCard,
	type PlannedCardColor,
	type PlannedColumn,
	type PlannedElement,
	PlannedElementType,
} from '../type';
import { toCardColor } from './board-import-card-color';
import { parseCssColor, type RgbColor } from './board-import-color';

// The limit of the board API for the title of a board.
export const BOARD_TITLE_MAX_LENGTH = 100;
export const BOARD_TITLE_FALLBACK = 'Import';

const LINE_BREAKS = /\s*[\r\n]+\s*/g;
const LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);
const LEADING_PROTOCOL = /^([a-z][a-z\d+.-]*:\/\/|mailto:|tel:|sms:)/i;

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
		if (board.description.trim() !== '') {
			notes.push({ type: BoardImportNoteType.BOARD_DESCRIPTION_LEFT_OUT });
		}
		const columns = board.sections.map((section) => this.planColumn(section, notes));
		const plan: BoardPlan = { version: BOARD_PLAN_VERSION, title, columns, notes };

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
			if (sourceTitle.trim() !== '') {
				notes.push({ type: BoardImportNoteType.BOARD_TITLE_REPLACED });
			}

			return BOARD_TITLE_FALLBACK;
		}

		if (isTooLong) {
			notes.push({ type: BoardImportNoteType.BOARD_TITLE_SHORTENED });
		}

		return shortTitle;
	}

	private planColumn(section: IntermediateSection, notes: BoardImportNote[]): PlannedColumn {
		const title = this.toSingleLine(section.title);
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
		const elements = card.elements.flatMap((element) => this.planElement(element, place, notes));
		const plannedCard: PlannedCard = { title, elements };
		const color = this.planCardColor(card.color, sectionColor);
		if (color !== undefined) {
			plannedCard.color = color;
		}

		return plannedCard;
	}

	// A column of the board has no colour. Thus a card without a colour of its own gets the colour of its section.
	private planCardColor(cardColor: string | undefined, sectionColor: string | undefined): PlannedCardColor | undefined {
		const sourceColor = this.toReadableColor(cardColor) ?? this.toReadableColor(sectionColor);
		const plannedColor = sourceColor === undefined ? undefined : toCardColor(sourceColor);

		return plannedColor;
	}

	private toReadableColor(sourceColor: string | undefined): RgbColor | undefined {
		const color = sourceColor === undefined ? undefined : parseCssColor(sourceColor);

		return color;
	}

	private planElement(element: IntermediateElement, place: NotePlace, notes: BoardImportNote[]): PlannedElement[] {
		if (element.type === IntermediateElementType.TEXT) {
			return [{ type: PlannedElementType.TEXT, html: element.html }];
		}

		if (element.type === IntermediateElementType.VIDEO_CONFERENCE) {
			// The board API removes HTML from the title of a card, but not from the title of a video conference element.
			const title = sanitizeRichText(place.cardTitle);

			return [{ type: PlannedElementType.VIDEO_CONFERENCE, title }];
		}

		if (element.type === IntermediateElementType.FILE && element.url !== undefined) {
			const { url, mimeType } = element;
			const name = this.toSingleLine(element.name);

			return [{ type: PlannedElementType.FILE, url, name, ...(mimeType !== undefined && { mimeType }) }];
		}

		// The switch of the instance for the link element is not checked. The client shows no link element when it is off.
		const url = element.type === IntermediateElementType.LINK ? this.toLinkUrl(element.url) : undefined;
		if (url !== undefined) {
			return [{ type: PlannedElementType.LINK, url }];
		}

		const note: BoardImportNote = { type: BoardImportNoteType.ELEMENT_LEFT_OUT, ...place, elementType: element.type };
		if (element.type === IntermediateElementType.NOT_SUPPORTED) {
			note.elementKind = element.kind;
		}
		notes.push(note);

		return [];
	}

	// Gives the normalized URL, or undefined when the board must not get the link.
	// An address without a protocol gets https, as in the link element of the client.
	private toLinkUrl(sourceUrl: string): string | undefined {
		const trimmedUrl = sourceUrl.trim();
		const hasProtocol = LEADING_PROTOCOL.test(trimmedUrl);
		const completeUrl = hasProtocol ? trimmedUrl : `https://${trimmedUrl}`;
		if (!URL.canParse(completeUrl)) {
			return undefined;
		}

		const url = new URL(completeUrl);
		if (!LINK_PROTOCOLS.has(url.protocol)) {
			return undefined;
		}

		return url.toString();
	}

	private toSingleLine(text: string): string {
		const singleLine = text.replace(LINE_BREAKS, ' ').trim();

		return singleLine;
	}
}
