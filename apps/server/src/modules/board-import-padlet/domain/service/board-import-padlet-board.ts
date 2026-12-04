import {
	BoardImportJobLogReason,
	BoardImportJobRejectedError,
	type BoardImportSource,
	type IntermediateBackground,
	type IntermediateBoard,
	type IntermediateCard,
	type IntermediateElement,
	IntermediateElementType,
	type IntermediateSection,
} from '@modules/board-import';
import { isJsonObject, type JsonObject } from './padlet-json';

export interface PadletBoardData {
	wall: JsonObject;
	// The fonts that a Padlet can have. The Padlet names its font with the id of one of them.
	fonts: JsonObject[];
	// Empty for a Padlet that does not show sections.
	sections: JsonObject[];
	posts: JsonObject[];
}

// Padlet names the wall "grid" and the columns "shelf".
const SUPPORTED_VIEWS: unknown[] = ['grid', 'shelf'];
const GROUP_BY_SECTION = 'section';

const toText = (value: unknown): string => (typeof value === 'string' ? value : '');

const toOptionalText = (value: unknown): string | undefined =>
	typeof value === 'string' && value !== '' ? value : undefined;

// The source gives an id as a number in one place and as a text in another.
const toId = (value: unknown): string | undefined => {
	const id = typeof value === 'number' ? String(value) : toOptionalText(value);

	return id;
};

const toSortIndex = (value: unknown): number => (typeof value === 'number' ? value : 0);

const toAttributes = (item: JsonObject): JsonObject => (isJsonObject(item.attributes) ? item.attributes : {});

const toArrangement = (wall: JsonObject): JsonObject =>
	isJsonObject(wall.wish_arrangement) ? wall.wish_arrangement : {};

// Each Padlet has a default section, but shows its sections only with this setting. The setting does not depend on
// the view of the Padlet.
export const hasPadletSections = (wall: JsonObject): boolean => {
	const hasSections = toArrangement(wall).group_by === GROUP_BY_SECTION;

	return hasSections;
};

export const checkPadletView = (wall: JsonObject): void => {
	if (!SUPPORTED_VIEWS.includes(wall.viz)) {
		throw new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_BOARD_TYPE_NOT_SUPPORTED);
	}
};

const mapElements = (post: JsonObject): IntermediateElement[] => {
	const body = toText(post.body);
	const elements: IntermediateElement[] =
		body.trim() === '' ? [] : [{ type: IntermediateElementType.TEXT, html: body }];

	return elements;
};

// Padlet gives no colour as null.
const mapCard = (post: JsonObject): IntermediateCard => {
	const card: IntermediateCard = {
		title: toText(post.subject),
		color: toOptionalText(post.color),
		authorId: toId(post.author_id),
		createdAt: toOptionalText(post.created_at),
		updatedAt: toOptionalText(post.updated_at),
		elements: mapElements(post),
	};

	return card;
};

// The first post of a Padlet has the highest sort index.
const sortPosts = (posts: JsonObject[]): JsonObject[] => {
	const sortedPosts = posts.map(toAttributes).sort((a, b) => toSortIndex(b.sort_index) - toSortIndex(a.sort_index));

	return sortedPosts;
};

// A post that names no section of the Padlet is in the default section, or in the first section when the Padlet
// names no default section.
const mapSections = (wall: JsonObject, sections: JsonObject[], posts: JsonObject[]): IntermediateSection[] => {
	const sectionsById = new Map<string, IntermediateSection>();
	const mappedSections = sections
		.map(toAttributes)
		.sort((a, b) => toSortIndex(a.sort_index) - toSortIndex(b.sort_index))
		.map((attributes): IntermediateSection => {
			const section: IntermediateSection = {
				title: toText(attributes.title),
				color: toOptionalText(attributes.color),
				cards: [],
			};
			const id = toId(attributes.id);
			if (id !== undefined && !sectionsById.has(id)) {
				sectionsById.set(id, section);
			}

			return section;
		});

	const defaultSection = sectionsById.get(toId(toArrangement(wall).default_section_id) ?? '') ?? mappedSections[0];
	for (const post of posts) {
		const section = sectionsById.get(toId(post.wall_section_id) ?? '') ?? defaultSection;
		section.cards.push(mapCard(post));
	}

	return mappedSections;
};

const mapBackground = (wall: JsonObject): IntermediateBackground | undefined => {
	const imageUrl = isJsonObject(wall.background) ? toOptionalText(wall.background.url) : undefined;
	const background = imageUrl === undefined ? undefined : { imageUrl };

	return background;
};

const mapFont = (wall: JsonObject, fonts: JsonObject[]): string | undefined => {
	const fontId = toId(wall.font_id);
	const font = fontId === undefined ? undefined : fonts.find((item) => toId(item.id) === fontId);
	const fontName = toOptionalText(font?.full_name);

	return fontName;
};

// Rejects with BoardImportJobRejectedError when the Padlet has a view that the import does not support. ADR 0015
// says what a source maps. A Padlet that does not show sections becomes one section without a title.
export const mapPadletBoard = (data: PadletBoardData, source: BoardImportSource): IntermediateBoard => {
	const { wall, fonts, sections } = data;
	checkPadletView(wall);

	const posts = sortPosts(data.posts);
	const mappedSections: IntermediateSection[] =
		hasPadletSections(wall) && sections.length > 0
			? mapSections(wall, sections, posts)
			: [{ title: '', cards: posts.map(mapCard) }];
	const intermediateBoard: IntermediateBoard = {
		version: 1,
		source: { ...source },
		title: toText(wall.title),
		description: toText(wall.description),
		background: mapBackground(wall),
		fontFamily: mapFont(wall, fonts),
		sections: mappedSections,
	};

	return intermediateBoard;
};
