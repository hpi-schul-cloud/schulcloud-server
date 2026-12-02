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
}

// Why the board does not have a file of the source.
export enum BoardImportFileNoteReason {
	TOO_LARGE = 'too-large',
	NOT_AVAILABLE = 'not-available',
	REFUSED = 'refused',
	TIME_LIMIT = 'time-limit',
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
	// The kind of an element that the intermediate model has no type for.
	elementKind?: string;
	// Only a note for a file that the import did not transfer has a reason.
	reason?: BoardImportFileNoteReason;
}
