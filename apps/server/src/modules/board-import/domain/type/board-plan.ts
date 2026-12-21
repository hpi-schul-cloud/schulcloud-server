import { type BoardImportNote } from './board-import-note';

// A job stores its board plan. A change of the plan that a stored plan does not fit needs a new version.
// Until the release of the import, the version stays 1: the jobs of the dev systems need not be kept.
export const BOARD_PLAN_VERSION = 1;

export enum PlannedElementType {
	TEXT = 'text',
	LINK = 'link',
	VIDEO_CONFERENCE = 'video-conference',
	FILE = 'file',
	COLLABORATIVE_TEXT_EDITOR = 'collaborative-text-editor',
}

interface PlannedTextElement {
	type: PlannedElementType.TEXT;
	// Has only formats that the client shows. The server sanitizes the HTML when it stores the element.
	html: string;
}

interface PlannedLinkElement {
	type: PlannedElementType.LINK;
	// The board API accepts each URL that is parseable. The planner permits only the safe protocols.
	url: string;
}

// The exporter creates the element only if the video conference is available in the board. It does not start a
// conference.
interface PlannedVideoConferenceElement {
	type: PlannedElementType.VIDEO_CONFERENCE;
	title: string;
}

// The plan holds no file content. The exporter loads the file from the URL, see ADR 0019.
export interface PlannedFileElement {
	type: PlannedElementType.FILE;
	url: string;
	name: string;
	// Without a caption, the caption of the element is the title that an H5P file names, or else the name.
	caption?: string;
	alternativeText?: string;
	mimeType?: string;
	// The size that the source names. The file can have another size.
	sizeInBytes?: number;
	// An H5P package. The board gets it as an H5P element or keeps it only as a file. The exporter writes the import
	// note of the file, because only the exporter knows what the board has. See ADR 0026 and ADR 0029.
	isH5p?: boolean;
}

// The plan holds no text of the source. Without source, the editor stays empty.
interface PlannedCollaborativeTextEditorElement {
	type: PlannedElementType.COLLABORATIVE_TEXT_EDITOR;
	source?: {
		// The address of the text in the source, for a link when the editor does not get the text.
		url: string;
		// The address on a file host of the source that gives the first text of the editor as HTML.
		textUrl: string;
	};
}

export type PlannedElement =
	| PlannedTextElement
	| PlannedLinkElement
	| PlannedVideoConferenceElement
	| PlannedFileElement
	| PlannedCollaborativeTextEditorElement;

// The colours that the colour picker of the client offers for a card. The board API accepts more colours, but the
// client shows a card with one of the other colours without colour.
export enum PlannedCardColor {
	LIGHT_GREEN = 'lightGreen',
	GREEN = 'green',
	CYAN = 'cyan',
	BLUE = 'blue',
	INDIGO = 'indigo',
	PURPLE = 'purple',
	PINK = 'pink',
	DEEP_ORANGE = 'deepOrange',
	AMBER = 'amber',
	BLUE_GREY = 'blueGrey',
	GREY = 'grey',
}

export interface PlannedCard {
	title: string;
	color?: PlannedCardColor;
	elements: PlannedElement[];
}

export interface PlannedColumn {
	title: string;
	cards: PlannedCard[];
}

export enum PlannedBoardLayout {
	COLUMNS = 'columns',
	LIST = 'list',
}

// The board that the import creates. It contains only content that the API of the board accepts.
export interface BoardPlan {
	version: number;
	title: string;
	// A plan without layout is a multi-column board.
	layout?: PlannedBoardLayout;
	columns: PlannedColumn[];
	// The notes of the planner. The exporter does not use them.
	notes: BoardImportNote[];
}
