import {
	BoardImportJobLogReason,
	BoardImportJobRejectedError,
	type BoardImportSource,
	type BoardImportSourceSummary,
	type IntermediateBoard,
	type IntermediateCard,
	type IntermediateConnection,
	type IntermediateCoordinates,
	type IntermediateElement,
	IntermediateElementType,
	type IntermediatePosition,
	type IntermediateSection,
	isJsonObject,
	type JsonObject,
	toJsonObject,
	toJsonObjects,
	toOptionalNumber,
	toOptionalText,
	toText,
} from '@modules/board-import';

const PINBOARD_TYPE = 0;
const TIMELINE_TYPE = 1;
const CHALKBOARD_TYPE = 2;
const WORLD_MAP_TYPE = 3;
const BLOG_TYPE = 4;
const PINBOARD_POSITION_FIELD = 'kanbanPosition';
const TIMELINE_POSITION_FIELD = 'timeLinePosition';
const CHALKBOARD_POSITION_FIELD = 'chalkBoardPosition';
// The mapping reads a card without a map position as a card without coordinates.
const WORLD_MAP_POSITION_FIELD = 'worldMapPosition';
const BLOG_POSITION_FIELD = 'storyPosition';
const CONNECTIONS_FIELD = 'connections';
// The source builds a download link for each attachment. When it fails for one attachment, the board is complete
// without that link.
const ATTACHMENT_LINK_FIELD = 'downloadLink';
const COLLAPSED_MODE = 2;
// A card is complete without this field. An error in it loses no more than an import note.
const MODE_FIELD = 'mode';
const HALF_TURN = 180;
const MAX_LATITUDE = 90;
const TURN = 360;
const NO_VIDEO_CONFERENCE = 'None';
const SIZE_PATTERN = /^\d+$/;
// TaskCards gives white to lists and cards that have no colour, so white is no colour.
const DEFAULT_COLOR = '#ffffff';
export const TASKCARDS_SECTION_TITLE_FOR_CARDS_WITHOUT_LIST = 'Ohne Spalte';

export const TASKCARDS_NOT_SUPPORTED_KIND_CONTACT = 'contact';

const toColor = (value: unknown): string | undefined => {
	const color = toOptionalText(value);
	const colorOrNone = color?.toLowerCase() === DEFAULT_COLOR ? undefined : color;

	return colorOrNone;
};

const toPosition = (value: unknown): number => (typeof value === 'number' ? value : 0);

const byPosition = <T extends { position: number }>(a: T, b: T): number => a.position - b.position;

// The source gives the size as text.
const toSize = (value: unknown): number | undefined => {
	const size = typeof value === 'string' && SIZE_PATTERN.test(value) ? Number(value) : undefined;

	return size;
};

const mapAttachment = (attachment: JsonObject): IntermediateElement => {
	const element: IntermediateElement = {
		type: IntermediateElementType.FILE,
		name: toText(attachment.filename),
		url: toOptionalText(attachment.downloadLink),
		mimeType: toOptionalText(attachment.mimetype),
		sizeInBytes: toSize(attachment.length),
	};

	return element;
};

const mapElements = (card: JsonObject): IntermediateElement[] => {
	const elements: IntermediateElement[] = [];
	const videoConference = toText(card.videoConference);
	const description = toText(card.description);
	const link = toText(card.link).trim();

	if (videoConference !== '' && videoConference !== NO_VIDEO_CONFERENCE) {
		elements.push({ type: IntermediateElementType.VIDEO_CONFERENCE });
	}
	if (description.trim() !== '') {
		elements.push({ type: IntermediateElementType.TEXT, html: description });
	}
	if (link !== '') {
		elements.push({ type: IntermediateElementType.LINK, url: link });
	}
	elements.push(...toJsonObjects(card.attachments).map(mapAttachment));
	// TaskCards names the contact function enableContract.
	if (card.enableContract === true) {
		elements.push({ type: IntermediateElementType.NOT_SUPPORTED, kind: TASKCARDS_NOT_SUPPORTED_KIND_CONTACT });
	}

	return elements;
};

const mapCard = (card: JsonObject): IntermediateCard => {
	const mappedCard: IntermediateCard = {
		title: toText(card.title),
		color: toColor(card.color),
		collapsed: card.mode === COLLAPSED_MODE ? true : undefined,
		elements: mapElements(card),
	};

	return mappedCard;
};

const mapSections = (board: JsonObject): IntermediateSection[] => {
	const lists = toJsonObjects(board.lists)
		.map((list) => {
			return { id: toText(list.id), position: toPosition(list.position), list };
		})
		.sort(byPosition);
	const cards = toJsonObjects(board.cards)
		.map((card) => {
			const kanbanPosition = toJsonObject(card.kanbanPosition);

			return { listId: toText(kanbanPosition.listId), position: toPosition(kanbanPosition.position), card };
		})
		.sort(byPosition);

	const cardsByListId = new Map<string, IntermediateCard[]>();
	for (const { id } of lists) {
		if (id !== '') {
			cardsByListId.set(id, []);
		}
	}
	const cardsWithoutList: IntermediateCard[] = [];
	for (const { listId, card } of cards) {
		const cardsOfList = cardsByListId.get(listId) ?? cardsWithoutList;
		cardsOfList.push(mapCard(card));
	}

	// The delete gives the cards of a list id that is used twice only to the first list.
	const sections = lists.map(({ id, list }): IntermediateSection => {
		const cardsOfList = cardsByListId.get(id) ?? [];
		cardsByListId.delete(id);
		const section: IntermediateSection = {
			title: toText(list.name),
			color: toColor(list.color),
			cards: cardsOfList,
		};

		return section;
	});
	if (cardsWithoutList.length > 0) {
		sections.push({ title: TASKCARDS_SECTION_TITLE_FOR_CARDS_WITHOUT_LIST, cards: cardsWithoutList });
	}

	return sections;
};

// The map of TaskCards repeats the world. A pin on a repeated world has a longitude outside of -180 to 180.
const toLongitudeOfOneWorld = (longitude: number): number => {
	const longitudeOfOneWorld =
		Math.abs(longitude) > HALF_TURN ? ((((longitude + HALF_TURN) % TURN) + TURN) % TURN) - HALF_TURN : longitude;

	return longitudeOfOneWorld;
};

const toCoordinates = (value: unknown): IntermediateCoordinates | undefined => {
	const position = toJsonObject(value);
	const latitude = toOptionalNumber(position.lat);
	const longitude = toOptionalNumber(position.lng);
	const coordinates =
		latitude === undefined || longitude === undefined || Math.abs(latitude) > MAX_LATITUDE
			? undefined
			: { latitude, longitude: toLongitudeOfOneWorld(longitude) };

	return coordinates;
};

type BoardStructure = Pick<IntermediateBoard, 'sections' | 'connections'>;

interface OrderedCard<T> {
	card: JsonObject;
	place?: T;
}

// The types without lists give each card a position of their own. The cards that have it come first, in the order
// of that position. The other cards come last, in the order of the answer.
const orderCards = <T>(
	board: JsonObject,
	toPlace: (card: JsonObject) => T | undefined,
	compare: (a: T, b: T) => number
): OrderedCard<T>[] => {
	const placedCards: { card: JsonObject; place: T }[] = [];
	const otherCards: OrderedCard<T>[] = [];
	for (const card of toJsonObjects(board.cards)) {
		const place = toPlace(card);
		if (place === undefined) {
			otherCards.push({ card });
		} else {
			placedCards.push({ card, place });
		}
	}
	placedCards.sort((a, b) => compare(a.place, b.place));
	const orderedCards = [...placedCards, ...otherCards];

	return orderedCards;
};

const mapOrderedCards = <T>(
	orderedCards: OrderedCard<T>[],
	mapPlacedCard: (card: JsonObject, place: T) => IntermediateCard = mapCard
): IntermediateCard[] => {
	const cards = orderedCards.map(({ card, place }) =>
		place === undefined ? mapCard(card) : mapPlacedCard(card, place)
	);

	return cards;
};

const mapSectionOfBoard = (board: JsonObject, cards: IntermediateCard[]): IntermediateSection => {
	const section: IntermediateSection = { title: toText(board.name), cards };

	return section;
};

const toOrderPosition = (value: unknown): number | undefined => {
	const position = isJsonObject(value) ? toOptionalNumber(value.position) : undefined;

	return position;
};

const byNumber = (a: number, b: number): number => a - b;

const mapWorldMap = (board: JsonObject): BoardStructure => {
	const orderedCards = orderCards(
		board,
		(card) => toCoordinates(card.worldMapPosition),
		(a, b) => a.longitude - b.longitude
	);
	const cards = mapOrderedCards(orderedCards, (card, coordinates) => {
		return { ...mapCard(card), coordinates };
	});
	const structure: BoardStructure = { sections: [mapSectionOfBoard(board, cards)] };

	return structure;
};

const mapOrderedBoard = (board: JsonObject, positionField: string): BoardStructure => {
	const orderedCards = orderCards(board, (card) => toOrderPosition(card[positionField]), byNumber);
	const cards = mapOrderedCards(orderedCards);
	const structure: BoardStructure = { sections: [mapSectionOfBoard(board, cards)] };

	return structure;
};

const toChalkboardPosition = (value: unknown): IntermediatePosition | undefined => {
	const chalkboardPosition = toJsonObject(value);
	const top = toOptionalNumber(chalkboardPosition.top);
	const left = toOptionalNumber(chalkboardPosition.left);
	if (top === undefined || left === undefined) {
		return undefined;
	}
	const position: IntermediatePosition = {
		top,
		left,
		width: toOptionalNumber(chalkboardPosition.width),
		height: toOptionalNumber(chalkboardPosition.height),
	};

	return position;
};

// TaskCards gives a connection with the card that it starts from, and names the two cards by their ids. All cards
// of a chalkboard are in the one section of the board.
const mapConnections = (cardsOfSection: JsonObject[]): IntermediateConnection[] => {
	const cardIndexById = new Map<unknown, number>();
	cardsOfSection.forEach((card, cardIndex) => {
		if (toOptionalText(card.id) !== undefined && !cardIndexById.has(card.id)) {
			cardIndexById.set(card.id, cardIndex);
		}
	});
	const connections = cardsOfSection
		.flatMap((card) =>
			isJsonObject(card.chalkBoardPosition) ? toJsonObjects(card.chalkBoardPosition.connections) : []
		)
		.flatMap((connection): IntermediateConnection[] => {
			const fromCardIndex = cardIndexById.get(connection.fromId);
			const toCardIndex = cardIndexById.get(connection.toId);
			if (fromCardIndex === undefined || toCardIndex === undefined) {
				return [];
			}
			const mappedConnection: IntermediateConnection = {
				from: { sectionIndex: 0, cardIndex: fromCardIndex },
				to: { sectionIndex: 0, cardIndex: toCardIndex },
				label: toOptionalText(connection.label),
			};

			return [mappedConnection];
		});

	return connections;
};

// The cards are in the order in which a reader reads the chalkboard: from top to bottom, and from left to right
// at the same height.
const mapChalkboard = (board: JsonObject): BoardStructure => {
	const orderedCards = orderCards(
		board,
		(card) => toChalkboardPosition(card.chalkBoardPosition),
		(a, b) => a.top - b.top || a.left - b.left
	);
	const cards = mapOrderedCards(orderedCards, (card, position) => {
		return { ...mapCard(card), position };
	});
	const structure: BoardStructure = { sections: [mapSectionOfBoard(board, cards)] };
	const connections = mapConnections(orderedCards.map(({ card }) => card));
	if (connections.length > 0) {
		structure.connections = connections;
	}

	return structure;
};

const mapPinboard = (board: JsonObject): BoardStructure => {
	const structure: BoardStructure = { sections: mapSections(board) };

	return structure;
};

const BOARD_TYPES = new Map<unknown, { positionField: string; mapStructure: (board: JsonObject) => BoardStructure }>([
	[PINBOARD_TYPE, { positionField: PINBOARD_POSITION_FIELD, mapStructure: mapPinboard }],
	[
		TIMELINE_TYPE,
		{
			positionField: TIMELINE_POSITION_FIELD,
			mapStructure: (board): BoardStructure => mapOrderedBoard(board, TIMELINE_POSITION_FIELD),
		},
	],
	[CHALKBOARD_TYPE, { positionField: CHALKBOARD_POSITION_FIELD, mapStructure: mapChalkboard }],
	[WORLD_MAP_TYPE, { positionField: WORLD_MAP_POSITION_FIELD, mapStructure: mapWorldMap }],
	[
		BLOG_TYPE,
		{
			positionField: BLOG_POSITION_FIELD,
			mapStructure: (board): BoardStructure => mapOrderedBoard(board, BLOG_POSITION_FIELD),
		},
	],
]);

const POSITION_FIELDS = new Set<unknown>([...BOARD_TYPES.values()].map(({ positionField }) => positionField));

// The path starts after the index of the card. The mapping does not read the position fields of the other board
// types, an error in a connection loses no more than that connection, and the fields for notes are optional.
const isCardFieldNotNeeded = (board: JsonObject, pathInCard: unknown[]): boolean => {
	const [field, subField] = pathInCard;
	const positionField = BOARD_TYPES.get(board.type)?.positionField;
	const isPositionFieldOfOtherType = POSITION_FIELDS.has(field) && field !== positionField;
	const isConnection = field === CHALKBOARD_POSITION_FIELD && subField === CONNECTIONS_FIELD;
	const isFieldNotNeeded = isPositionFieldOfOtherType || isConnection || field === MODE_FIELD;

	return isFieldNotNeeded;
};

const isAttachmentLinkPath = (pathInCard: unknown[]): boolean => {
	const [attachments, attachmentIndex, field] = pathInCard;
	const isAttachmentLink =
		pathInCard.length === 3 &&
		attachments === 'attachments' &&
		typeof attachmentIndex === 'number' &&
		field === ATTACHMENT_LINK_FIELD;

	return isAttachmentLink;
};

// The path is the one of a field error in the GraphQL answer. It starts at the board.
export const isTaskcardsErrorAccepted = (board: JsonObject, path: unknown[]): boolean => {
	const [boardField, cards, cardIndex, ...pathInCard] = path;
	const isCardPath = boardField === 'board' && cards === 'cards' && typeof cardIndex === 'number';
	const isAccepted =
		isCardPath &&
		(isAttachmentLinkPath(pathInCard) ||
			pathInCard[0] === WORLD_MAP_POSITION_FIELD ||
			isCardFieldNotNeeded(board, pathInCard));

	return isAccepted;
};

// A type of null comes with a field error, so it is not known.
export const hasNotSupportedTaskcardsBoardType = (board: JsonObject): boolean =>
	typeof board.type === 'number' && !BOARD_TYPES.has(board.type);

// Rejects with BoardImportJobRejectedError when the board has a type that the import does not support. ADR 0015
// says what a source maps.
export const mapTaskcardsBoard = (board: JsonObject, source: BoardImportSource): IntermediateBoard => {
	const mapStructure = BOARD_TYPES.get(board.type)?.mapStructure;
	if (mapStructure === undefined) {
		throw new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_BOARD_TYPE_NOT_SUPPORTED);
	}

	const intermediateBoard: IntermediateBoard = {
		version: 1,
		source: { ...source },
		title: toText(board.name),
		description: toText(board.description),
		...mapStructure(board),
	};

	return intermediateBoard;
};

// Rejects with BoardImportJobRejectedError when the board has a type that the import does not support. The sections
// come from the mapping of the board, so the board needs the fields that give a card its section.
export const summarizeTaskcardsBoard = (board: JsonObject): BoardImportSourceSummary => {
	const mapStructure = BOARD_TYPES.get(board.type)?.mapStructure;
	if (mapStructure === undefined) {
		throw new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_BOARD_TYPE_NOT_SUPPORTED);
	}

	const summary: BoardImportSourceSummary = {
		title: toText(board.name),
		sectionCount: mapStructure(board).sections.length,
		cardCount: toJsonObjects(board.cards).length,
	};

	return summary;
};
