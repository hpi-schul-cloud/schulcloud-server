import {
	type BoardImportSource,
	type IntermediateBackground,
	type IntermediateBoard,
	type IntermediateCard,
	type IntermediateCoordinates,
	type IntermediateElement,
	IntermediateElementType,
	type IntermediatePosition,
	type IntermediateSection,
} from '@modules/board-import';
import { mapPadletAttachment } from './board-import-padlet-attachment';
import { isJsonObject, type JsonObject, toObject, toOptionalText, toText } from './padlet-json';

export interface PadletBoardData {
	wall: JsonObject;
	// Empty for a Padlet that does not show sections.
	sections: JsonObject[];
	posts: JsonObject[];
}

const GROUP_BY_SECTION = 'section';
const VIEW_MAP = 'map';
const VIEW_CANVAS = 'free';

type MapPost = (post: JsonObject) => IntermediateCard;

export const PADLET_NOT_SUPPORTED_KIND_CUSTOM_FIELD = 'custom-field';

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

const hasCustomFields = (post: JsonObject): boolean => {
	const hasFields = isJsonObject(post.custom_properties) && Object.keys(post.custom_properties).length > 0;

	return hasFields;
};

// A post has at most one attachment. Padlet shows it after the text.
const mapElements = (post: JsonObject, isFileOfSource: (url: string) => boolean): IntermediateElement[] => {
	const body = toText(post.body);
	const elements: IntermediateElement[] = [];
	if (body.trim() !== '') {
		elements.push({ type: IntermediateElementType.TEXT, html: body });
	}
	const attachment = mapPadletAttachment(post, isFileOfSource);
	if (attachment !== undefined) {
		elements.push(attachment);
	}
	if (hasCustomFields(post)) {
		elements.push({ type: IntermediateElementType.NOT_SUPPORTED, kind: PADLET_NOT_SUPPORTED_KIND_CUSTOM_FIELD });
	}

	return elements;
};

const toNumber = (value: unknown): number | undefined =>
	typeof value === 'number' && Number.isFinite(value) ? value : undefined;

// Padlet gives the place of a post without one as an empty object. The planner leaves out a place outside the map.
const toCoordinates = (value: unknown): IntermediateCoordinates | undefined => {
	const place = toObject(value);
	const latitude = toNumber(place.latitude);
	const longitude = toNumber(place.longitude);
	const coordinates = latitude === undefined || longitude === undefined ? undefined : { latitude, longitude };

	return coordinates;
};

// Padlet fills the title of a post with the name of its place, but the user can change the title.
const mapLocationName = (post: JsonObject, title: string): IntermediateElement[] => {
	const name = toText(post.location_name).trim();
	const elements: IntermediateElement[] =
		name === '' || name === title.trim() ? [] : [{ type: IntermediateElementType.LOCATION, name }];

	return elements;
};

// Each post of a canvas has a free place, also when Padlet gives no numbers for it.
const toPosition = (post: JsonObject): IntermediatePosition => {
	const place = toObject(post.position);
	const position: IntermediatePosition = {
		top: toNumber(post.top) ?? toNumber(place.top) ?? 0,
		left: toNumber(post.left) ?? toNumber(place.left) ?? 0,
	};

	return position;
};

// Padlet gives no colour as null. A colour fills the whole post. A post has a place on a map only in the map view,
// and a free place only on a canvas.
const mapCard = (
	post: JsonObject,
	isFileOfSource: (url: string) => boolean,
	isMap: boolean,
	isCanvas: boolean
): IntermediateCard => {
	const color = toOptionalText(post.color);
	const title = toText(post.subject);
	const card: IntermediateCard = {
		title,
		color,
		colorFilled: color === undefined ? undefined : true,
		contentHidden: post.is_content_hidden === true ? true : undefined,
		coordinates: isMap ? toCoordinates(post.location_point) : undefined,
		position: isCanvas ? toPosition(post) : undefined,
		elements: [...(isMap ? mapLocationName(post, title) : []), ...mapElements(post, isFileOfSource)],
	};

	return card;
};

const isPinned = (post: JsonObject): boolean => post.pinned_at !== null && post.pinned_at !== undefined;

// Padlet shows the pinned posts first. The import uses the manual order of Padlet, where the first post has the
// highest sort index, also when the Padlet sorts its posts in another way.
const sortPosts = (posts: JsonObject[]): JsonObject[] => {
	const sortedPosts = posts
		.map(toAttributes)
		.sort((a, b) => Number(isPinned(b)) - Number(isPinned(a)) || toSortIndex(b.sort_index) - toSortIndex(a.sort_index));

	return sortedPosts;
};

// A post that names no section of the Padlet is in the default section, or in the first section when the Padlet
// names no default section.
const mapSections = (
	wall: JsonObject,
	sections: JsonObject[],
	posts: JsonObject[],
	mapPost: MapPost
): IntermediateSection[] => {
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
		section.cards.push(mapPost(post));
	}

	return mappedSections;
};

const mapBackground = (wall: JsonObject): IntermediateBackground | undefined => {
	const imageUrl = isJsonObject(wall.background) ? toOptionalText(wall.background.url) : undefined;
	const background = imageUrl === undefined ? undefined : { imageUrl };

	return background;
};

// ADR 0015 says what a source maps. A Padlet that does not show sections becomes one section without a title. The
// view of the Padlet makes no difference to the sections.
export const mapPadletBoard = (
	data: PadletBoardData,
	source: BoardImportSource,
	isFileOfSource: (url: string) => boolean
): IntermediateBoard => {
	const { wall, sections } = data;

	const posts = sortPosts(data.posts);
	const isMap = wall.viz === VIEW_MAP;
	const isCanvas = wall.viz === VIEW_CANVAS;
	const mapPost: MapPost = (post) => mapCard(post, isFileOfSource, isMap, isCanvas);
	const mappedSections: IntermediateSection[] =
		hasPadletSections(wall) && sections.length > 0
			? mapSections(wall, sections, posts, mapPost)
			: [{ title: '', cards: posts.map(mapPost) }];
	const intermediateBoard: IntermediateBoard = {
		version: 1,
		source: { ...source },
		title: toText(wall.title),
		description: toText(wall.description),
		background: mapBackground(wall),
		sections: mappedSections,
	};

	return intermediateBoard;
};
