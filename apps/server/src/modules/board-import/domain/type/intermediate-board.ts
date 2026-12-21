import { type BoardImportSource } from './board-import-source';

export enum IntermediateElementType {
	TEXT = 'text',
	LINK = 'link',
	FILE = 'file',
	LOCATION = 'location',
	VIDEO_CONFERENCE = 'video-conference',
	COLLABORATIVE_TEXT = 'collaborative-text',
	QR_CODE = 'qr-code',
	NOT_SUPPORTED = 'not-supported',
}

// A source puts this attribute on an <a> in the HTML of a text when the link goes to another card of the source.
export const INTERMEDIATE_CARD_REFERENCE_ATTRIBUTE = 'data-card-reference';

interface IntermediateTextElement {
	type: IntermediateElementType.TEXT;
	// HTML as the source gives it. It is not sanitized.
	html: string;
	// The source has a button that reads the text aloud.
	readAloud?: boolean;
}

interface IntermediateLinkElement {
	type: IntermediateElementType.LINK;
	url: string;
	// The source shows the page of the address in the card.
	embedded?: boolean;
}

// The model holds no file content. The URL points to the file in the source.
interface IntermediateFileElement {
	type: IntermediateElementType.FILE;
	name: string;
	url?: string;
	mimeType?: string;
	sizeInBytes?: number;
	// The text that the source shows with the file.
	caption?: string;
	alternativeText?: string;
}

// A place that the source shows on a map.
interface IntermediateLocationElement {
	type: IntermediateElementType.LOCATION;
	name: string;
}

interface IntermediateVideoConferenceElement {
	type: IntermediateElementType.VIDEO_CONFERENCE;
}

// A text that the readers of the source edit together. The model holds no content of the text.
interface IntermediateCollaborativeTextElement {
	type: IntermediateElementType.COLLABORATIVE_TEXT;
	// The address of the text in the source.
	url?: string;
	// The address on a file host of the source that gives the content of the text as HTML.
	textUrl?: string;
}

// A code that the source draws for an address or for another text.
interface IntermediateQrCodeElement {
	type: IntermediateElementType.QR_CODE;
	content: string;
}

// Content of the source that the model has no type for. The source decides the value of kind.
interface IntermediateNotSupportedElement {
	type: IntermediateElementType.NOT_SUPPORTED;
	kind: string;
	// The part of the content that is readable as text, as HTML of the source. It is not sanitized.
	html?: string;
}

export type IntermediateElement =
	| IntermediateTextElement
	| IntermediateLinkElement
	| IntermediateFileElement
	| IntermediateLocationElement
	| IntermediateVideoConferenceElement
	| IntermediateCollaborativeTextElement
	| IntermediateQrCodeElement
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

// Names a card of the model by its place: the index of its section and its index in that section.
export interface IntermediateCardReference {
	sectionIndex: number;
	cardIndex: number;
}

// A line that the source draws from one card to another card.
export interface IntermediateConnection {
	from: IntermediateCardReference;
	to: IntermediateCardReference;
	label?: string;
}

export enum IntermediateAnnotationType {
	ARROW = 'arrow',
	LABEL = 'label',
}

// A drawing that the source puts on the surface of the board and that is not part of a card. The model holds no
// content and no place of the drawing.
export interface IntermediateAnnotation {
	type: IntermediateAnnotationType;
}

export interface IntermediateCard extends IntermediateVisibility {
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
	connections?: IntermediateConnection[];
	annotations?: IntermediateAnnotation[];
	// The source shows the board in a layout that the source module does not know. The sections and cards are then
	// in the default layout of the source.
	layoutNotKnown?: boolean;
	sections: IntermediateSection[];
}
