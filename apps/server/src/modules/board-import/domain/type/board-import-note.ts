export enum BoardImportNoteType {
	BOARD_TITLE_SHORTENED = 'board-title-shortened',
	BOARD_TITLE_REPLACED = 'board-title-replaced',
	BOARD_DESCRIPTION_LEFT_OUT = 'board-description-left-out',
	SECTION_DESCRIPTION_LEFT_OUT = 'section-description-left-out',
	CARD_LABEL_LEFT_OUT = 'card-label-left-out',
	ACCESS_RESTRICTION_LEFT_OUT = 'access-restriction-left-out',
	ELEMENT_LEFT_OUT = 'element-left-out',
	ELEMENT_SIMPLIFIED = 'element-simplified',
	FILE_REPLACED_BY_LINK = 'file-replaced-by-link',
	// One note for a board, not one for each text.
	TEXT_FORMATTING_LOST = 'text-formatting-lost',
	MAP_VIEW_LEFT_OUT = 'map-view-left-out',
	FREE_ARRANGEMENT_LEFT_OUT = 'free-arrangement-left-out',
	// One note for the connections between cards and for the annotations of the board.
	CONNECTIONS_LEFT_OUT = 'connections-left-out',
	SOURCE_LAYOUT_NOT_KNOWN = 'source-layout-not-known',
}

// One content of the source that the board does not contain as the source has it.
// A note names the place with the titles of the plan. It holds no other content of the source.
export interface BoardImportNote {
	type: BoardImportNoteType;
	sectionTitle?: string;
	cardTitle?: string;
	// The name of the element type in the intermediate model or in the board plan. It is text, so that a note does
	// not depend on a version of a model.
	elementType?: string;
	// The kind of an element that the intermediate model has no type for, or of a file with content that the board
	// cannot run.
	elementKind?: string;
}

export const H5P_ELEMENT_KIND = 'h5p';
