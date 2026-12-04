import { type BoardImportSource } from './board-import-source';

export enum IntermediateElementType {
	TEXT = 'text',
	LINK = 'link',
	FILE = 'file',
	VIDEO_CONFERENCE = 'video-conference',
	NOT_SUPPORTED = 'not-supported',
}

interface IntermediateTextElement {
	type: IntermediateElementType.TEXT;
	// HTML as the source gives it. It is not sanitized.
	html: string;
}

interface IntermediateLinkElement {
	type: IntermediateElementType.LINK;
	url: string;
}

// The model holds no file content. The URL points to the file in the source.
interface IntermediateFileElement {
	type: IntermediateElementType.FILE;
	name: string;
	url?: string;
	mimeType?: string;
	sizeInBytes?: number;
}

interface IntermediateVideoConferenceElement {
	type: IntermediateElementType.VIDEO_CONFERENCE;
}

// Content of the source that the model has no type for. The source decides the value of kind.
interface IntermediateNotSupportedElement {
	type: IntermediateElementType.NOT_SUPPORTED;
	kind: string;
}

export type IntermediateElement =
	| IntermediateTextElement
	| IntermediateLinkElement
	| IntermediateFileElement
	| IntermediateVideoConferenceElement
	| IntermediateNotSupportedElement;

// A missing value means that the source does not have the property or does not use it.
interface IntermediateVisibility {
	// The source does not show the section or card to a reader.
	hidden?: boolean;
	// The time window in which the source shows the section or card, as the source gives it.
	visibleFrom?: string;
	visibleUntil?: string;
	titleHidden?: boolean;
}

// The place of a card on a map, in degrees.
export interface IntermediateCoordinates {
	latitude: number;
	longitude: number;
}

// The place of a card on a surface without columns, in the unit of the source.
export interface IntermediatePosition {
	top: number;
	left: number;
	width?: number;
	height?: number;
}

// A line that the source draws from one card to another card.
export interface IntermediateConnection {
	fromCardId: string;
	toCardId: string;
	label?: string;
}

export interface IntermediateCard extends IntermediateVisibility {
	// The id of the card in the source. A connection names its cards with it.
	id?: string;
	title: string;
	// A short text that the source shows above the title.
	label?: string;
	color?: string;
	// The colour fills the card. Without it, the source shows the colour only as an accent.
	colorFilled?: boolean;
	collapsed?: boolean;
	// The source shows the card to a reader, but not its elements.
	contentHidden?: boolean;
	// The source shows the elements of the card only after the reader enters a password.
	passwordProtected?: boolean;
	coordinates?: IntermediateCoordinates;
	position?: IntermediatePosition;
	elements: IntermediateElement[];
}

export enum IntermediateSectionWidth {
	WIDE = 'wide',
	DOUBLE = 'double',
}

export interface IntermediateSection extends IntermediateVisibility {
	title: string;
	description?: string;
	color?: string;
	width?: IntermediateSectionWidth;
	cards: IntermediateCard[];
}

export interface IntermediateBackground {
	color?: string;
	// The address of the image in the source. The model holds no image content.
	imageUrl?: string;
}

export enum IntermediateBoardLayout {
	COLUMNS = 'columns',
	LIST = 'list',
}

// See ADR 0015. The order of the sections and cards is the order of the source.
export interface IntermediateBoard {
	version: 1;
	source: BoardImportSource;
	title: string;
	description: string;
	tags?: string[];
	background?: IntermediateBackground;
	// The font of the whole board, as a CSS font family.
	fontFamily?: string;
	// Missing when the source does not set how the sections are shown.
	layout?: IntermediateBoardLayout;
	connections?: IntermediateConnection[];
	sections: IntermediateSection[];
}
