import {
	BoardImportJobLogReason,
	BoardImportJobRejectedError,
	type BoardImportSource,
	type IntermediateBoard,
	IntermediateBoardView,
	type IntermediateCard,
	type IntermediateCoordinates,
	type IntermediateElement,
	IntermediateElementType,
	type IntermediateSection,
} from '@modules/board-import';
import { isJsonObject, type JsonObject } from './taskcards-json';

const PINBOARD_TYPE = 0;
const WORLD_MAP_TYPE = 3;
const HALF_TURN = 180;
const TURN = 360;
const NO_VIDEO_CONFERENCE = 'None';
const SIZE_PATTERN = /^\d+$/;
// TaskCards gives white to lists and cards that have no colour, so white is no colour.
const DEFAULT_COLOR = '#ffffff';
export const TASKCARDS_SECTION_TITLE_FOR_CARDS_WITHOUT_LIST = 'Ohne Spalte';

export const TASKCARDS_NOT_SUPPORTED_KIND_CONTACT = 'contact';

const toText = (value: unknown): string => (typeof value === 'string' ? value : '');

const toOptionalText = (value: unknown): string | undefined =>
	typeof value === 'string' && value !== '' ? value : undefined;

const toColor = (value: unknown): string | undefined => {
	const color = toOptionalText(value);
	const colorOrNone = color?.toLowerCase() === DEFAULT_COLOR ? undefined : color;

	return colorOrNone;
};

const toPosition = (value: unknown): number => (typeof value === 'number' ? value : 0);

const toObjects = (value: unknown): JsonObject[] => (Array.isArray(value) ? value.filter(isJsonObject) : []);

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
	elements.push(...toObjects(card.attachments).map(mapAttachment));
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
		elements: mapElements(card),
	};

	return mappedCard;
};

const mapSections = (board: JsonObject): IntermediateSection[] => {
	const lists = toObjects(board.lists)
		.map((list) => {
			return { id: toText(list.id), position: toPosition(list.position), list };
		})
		.sort(byPosition);
	const cards = toObjects(board.cards)
		.map((card) => {
			const kanbanPosition = isJsonObject(card.kanbanPosition) ? card.kanbanPosition : {};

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
	const position = isJsonObject(value) ? value : {};
	const { lat, lng } = position;
	const coordinates =
		typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng)
			? { latitude: lat, longitude: toLongitudeOfOneWorld(lng) }
			: undefined;

	return coordinates;
};

// A world map has no lists. Its cards go into one section, from west to east. The cards without coordinates come
// last, in the order of the answer.
const mapWorldMapSection = (board: JsonObject): IntermediateSection => {
	const cardsOnMap: (IntermediateCard & { coordinates: IntermediateCoordinates })[] = [];
	const cardsWithoutCoordinates: IntermediateCard[] = [];
	for (const card of toObjects(board.cards)) {
		const coordinates = toCoordinates(card.worldMapPosition);
		if (coordinates === undefined) {
			cardsWithoutCoordinates.push(mapCard(card));
		} else {
			cardsOnMap.push({ ...mapCard(card), coordinates });
		}
	}
	cardsOnMap.sort((a, b) => a.coordinates.longitude - b.coordinates.longitude);
	const section: IntermediateSection = {
		title: toText(board.name),
		cards: [...cardsOnMap, ...cardsWithoutCoordinates],
	};

	return section;
};

const isSupportedType = (type: unknown): boolean => type === PINBOARD_TYPE || type === WORLD_MAP_TYPE;

// A type of null comes with a field error, so it is not known.
export const hasNotSupportedTaskcardsBoardType = (board: JsonObject): boolean =>
	typeof board.type === 'number' && !isSupportedType(board.type);

// Rejects with BoardImportJobRejectedError when the board has a type that the import does not support. ADR 0015
// says what a source maps.
export const mapTaskcardsBoard = (board: JsonObject, source: BoardImportSource): IntermediateBoard => {
	if (!isSupportedType(board.type)) {
		throw new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_BOARD_TYPE_NOT_SUPPORTED);
	}

	const isWorldMap = board.type === WORLD_MAP_TYPE;
	const intermediateBoard: IntermediateBoard = {
		version: 1,
		source: { ...source },
		title: toText(board.name),
		description: toText(board.description),
		sections: isWorldMap ? [mapWorldMapSection(board)] : mapSections(board),
	};
	if (isWorldMap) {
		intermediateBoard.view = IntermediateBoardView.MAP;
	}

	return intermediateBoard;
};
