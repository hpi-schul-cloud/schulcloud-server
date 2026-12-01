import { type BoardImportNote } from './board-import-note';

// A job stores its board plan. A change of the plan that a stored plan does not fit needs a new version.
// Until the release of the import, the version stays 1: the jobs of the dev systems need not be kept.
export const BOARD_PLAN_VERSION = 1;

export enum PlannedElementType {
	TEXT = 'text',
	LINK = 'link',
	VIDEO_CONFERENCE = 'video-conference',
}

interface PlannedTextElement {
	type: PlannedElementType.TEXT;
	// The server sanitizes the HTML when it stores the element.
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

export type PlannedElement = PlannedTextElement | PlannedLinkElement | PlannedVideoConferenceElement;

export interface PlannedCard {
	title: string;
	elements: PlannedElement[];
}

export interface PlannedColumn {
	title: string;
	cards: PlannedCard[];
}

// The board that the import creates. It contains only content that the API of the board accepts.
export interface BoardPlan {
	version: number;
	title: string;
	columns: PlannedColumn[];
	// The notes of the planner. The exporter does not use them.
	notes: BoardImportNote[];
}
