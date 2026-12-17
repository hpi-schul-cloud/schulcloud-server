import {
	type BoardImportSource,
	type IntermediateAnnotation,
	IntermediateAnnotationType,
	type IntermediateBackground,
	type IntermediateBoard,
	type IntermediateCard,
	type IntermediatePosition,
	type IntermediateSection,
	IntermediateSectionWidth,
	isVisibleCssColor,
} from '@modules/board-import';
import { mapEdumapsContent } from './edumaps-content';
import { type EdumapsExport, type EdumapsObject, toEdumapsObjects } from './edumaps-export';

const PINBOARD_FORMAT = 0;
const TIMELINE_FORMAT = 1;
const STICKER_WALL_FORMAT = 2;
const GALLERY_FORMAT = 3;
const JOURNAL_FORMAT = 4;
const WHOLE_NUMBER = /^\d+$/;
// Edumaps gives the position of a box as "x y". A box can be left of or above the origin.
const BOX_POSITION = /^(-?\d+) (-?\d+)$/;

const PATH_FLAG_TITLE_HIDDEN = 2;
const PATH_FLAG_HIDDEN = 8;
const BOX_FLAG_COLLAPSED = 4;
const BOX_FLAG_COLOR_FILLED = 16;
const BOX_FLAG_PASSWORD_PROTECTED = 32;
const BOX_FLAG_TITLE_HIDDEN = 64;
const BOX_FLAG_HIDDEN = 8192;
const BOX_FLAG_CONTENT_HIDDEN = 16384;

const WIDTHS: Record<number, IntermediateSectionWidth> = {
	1: IntermediateSectionWidth.WIDE,
	2: IntermediateSectionWidth.DOUBLE,
};

// The export has only the number of the font and the code of a predefined background. The names of the fonts and
// the addresses of the images are the ones that the web app of Edumaps uses. They are not part of the documented format.
const DEFAULT_FONT = 'Hanken Grotesk';
const FONTS: Record<number, string> = {
	1: 'Raleway',
	2: 'Comic Sans MS',
	3: 'Consolas',
	4: 'Courier New',
	5: 'Garamond',
	6: 'Georgia',
	7: 'Impact',
	8: 'Tahoma, Geneva',
	9: 'Times New Roman',
	10: 'Trebuchet MS',
	11: 'Verdana',
	12: 'OpenDyslexic',
	13: 'AtkinsonHyperlegible',
	14: 'Lexend',
	15: 'Tiresias',
	16: 'Mona Sans',
	18: 'Arial',
};
const BACKGROUND_IMAGE_BASE_URL = 'https://www.edumaps.de/img/mapbg';
const DEFAULT_BACKGROUND_IMAGE = 's21';
const VECTOR_BACKGROUND_IMAGE = /^s([1-9]|1\d|2[01])$/;
const PHOTO_BACKGROUND_IMAGE = /^(p[0-3]|i([1-9]|[12]\d|3[0-3]))$/;
// Edumaps separates tags only with spaces. A comma is part of a tag.
const TAG_SEPARATOR = /\s+/;

// In the export, a missing field, null and an empty text mean the default value.
const toOptionalText = (value: unknown): string | undefined =>
	typeof value === 'string' && value !== '' ? value : undefined;

const toText = (value: unknown): string => toOptionalText(value) ?? '';

// The export gives a number as text. A value that is not a whole number means the default value 0.
const toNumber = (value: unknown): number => {
	const text = typeof value === 'number' ? String(value) : value;
	const number = typeof text === 'string' && WHOLE_NUMBER.test(text) ? Number(text) : 0;

	return number;
};

// The export gives the switches of a column or box as the sum of their bits.
const toFlag = (flags: number, bit: number): true | undefined => ((flags & bit) === 0 ? undefined : true);

// A column and a box have the same fields for the visibility, but other bits for the switches.
const mapVisibility = (
	columnOrBox: EdumapsObject,
	flags: number,
	hiddenBit: number,
	titleHiddenBit: number
): Pick<IntermediateCard, 'hidden' | 'visibleFrom' | 'visibleUntil' | 'titleHidden'> => {
	const visibility = {
		hidden: toFlag(flags, hiddenBit),
		visibleFrom: toOptionalText(columnOrBox.visiblefrom),
		visibleUntil: toOptionalText(columnOrBox.visibleuntil),
		titleHidden: toFlag(flags, titleHiddenBit),
	};

	return visibility;
};

const mapBox = (box: EdumapsObject): IntermediateCard => {
	const flags = toNumber(box.flags);
	const card: IntermediateCard = {
		title: toText(box.title),
		label: toOptionalText(box.subject),
		color: toOptionalText(box.color),
		colorFilled: toFlag(flags, BOX_FLAG_COLOR_FILLED),
		collapsed: toFlag(flags, BOX_FLAG_COLLAPSED),
		contentHidden: toFlag(flags, BOX_FLAG_CONTENT_HIDDEN),
		passwordProtected: toFlag(flags, BOX_FLAG_PASSWORD_PROTECTED),
		...mapVisibility(box, flags, BOX_FLAG_HIDDEN, BOX_FLAG_TITLE_HIDDEN),
		elements: mapEdumapsContent(toText(box.content)),
	};

	return card;
};

type BoxMapper = (box: EdumapsObject) => IntermediateCard;

const mapPath = (path: EdumapsObject, mapBoxOfFormat: BoxMapper): IntermediateSection => {
	const flags = toNumber(path.flags);
	const section: IntermediateSection = {
		title: toText(path.title),
		description: toOptionalText(path.annotation),
		color: toOptionalText(path.color),
		width: WIDTHS[toNumber(path.widthmode)],
		...mapVisibility(path, flags, PATH_FLAG_HIDDEN, PATH_FLAG_TITLE_HIDDEN),
		cards: toEdumapsObjects(path.boxes).map(mapBoxOfFormat),
	};

	return section;
};

const mapColumnsToSections = (edumapsExport: EdumapsExport): IntermediateSection[] =>
	edumapsExport.paths.map((path) => mapPath(path, mapBox));

// Edumaps shows no columns in these formats. All boxes are in one section, in the order of the columns and boxes.
// A box keeps what its column gives to it: the colour and the visibility. As on a pinboard, a box colour that is
// not visible does not hide the colour of its column.
const mapBoxesToOneSection = (edumapsExport: EdumapsExport, mapBoxOfFormat: BoxMapper): IntermediateSection[] => {
	const cards = edumapsExport.paths.flatMap((path) => {
		const column = mapPath(path, mapBoxOfFormat);
		const cardsOfColumn = column.cards.map((card): IntermediateCard => {
			return {
				...card,
				color: isVisibleCssColor(card.color) ? card.color : column.color,
				hidden: card.hidden ?? column.hidden,
				visibleFrom: card.visibleFrom ?? column.visibleFrom,
				visibleUntil: card.visibleUntil ?? column.visibleUntil,
			};
		});

		return cardsOfColumn;
	});
	const section: IntermediateSection = { title: edumapsExport.title, cards };

	return [section];
};

const toPosition = (value: unknown): IntermediatePosition | undefined => {
	const match = BOX_POSITION.exec(toText(value));
	const position = match === null ? undefined : { top: Number(match[2]), left: Number(match[1]) };

	return position;
};

// An export of another format can have positions from a time when the map was a sticker wall. Thus only the
// sticker wall reads them.
const mapBoxWithPosition = (box: EdumapsObject): IntermediateCard => {
	const card: IntermediateCard = { ...mapBox(box), position: toPosition(box.position) };

	return card;
};

const mapAnnotations = (edumapsExport: EdumapsExport): IntermediateAnnotation[] => {
	const arrows = edumapsExport.arrows.map((): IntermediateAnnotation => {
		return { type: IntermediateAnnotationType.ARROW };
	});
	const labels = edumapsExport.labels.map((): IntermediateAnnotation => {
		return { type: IntermediateAnnotationType.LABEL };
	});

	const annotations = [...arrows, ...labels];

	return annotations;
};

interface MappedLayout {
	sections: IntermediateSection[];
	annotations?: IntermediateAnnotation[];
}

const mapColumnLayout = (edumapsExport: EdumapsExport): MappedLayout => {
	return { sections: mapColumnsToSections(edumapsExport) };
};

const mapOneSectionLayout = (edumapsExport: EdumapsExport): MappedLayout => {
	return { sections: mapBoxesToOneSection(edumapsExport, mapBox) };
};

// Only the sticker wall reads arrows and labels: an export of another format can have them from a time when the map
// was a sticker wall.
const mapStickerWallLayout = (edumapsExport: EdumapsExport): MappedLayout => {
	return {
		sections: mapBoxesToOneSection(edumapsExport, mapBoxWithPosition),
		annotations: mapAnnotations(edumapsExport),
	};
};

const MAP_FORMATS = new Map<number, (edumapsExport: EdumapsExport) => MappedLayout>([
	[PINBOARD_FORMAT, mapColumnLayout],
	// Edumaps shows each column of a timeline as a row.
	[TIMELINE_FORMAT, mapColumnLayout],
	[STICKER_WALL_FORMAT, mapStickerWallLayout],
	[GALLERY_FORMAT, mapOneSectionLayout],
	[JOURNAL_FORMAT, mapOneSectionLayout],
]);

const findMapLayout = (edumapsExport: EdumapsExport): ((edumapsExport: EdumapsExport) => MappedLayout) | undefined =>
	MAP_FORMATS.get(toNumber(edumapsExport.mapdata.mapformat));

// Gives the number of sections of mapEdumapsExport without the mapping of the boxes.
export const countEdumapsSections = (edumapsExport: EdumapsExport): number => {
	const mapLayout = findMapLayout(edumapsExport) ?? mapColumnLayout;
	const sectionCount = mapLayout === mapColumnLayout ? edumapsExport.paths.length : 1;

	return sectionCount;
};

const toBackgroundImageUrl = (code: string): string | undefined => {
	if (VECTOR_BACKGROUND_IMAGE.test(code)) {
		return `${BACKGROUND_IMAGE_BASE_URL}/${code}.svg`;
	}
	if (PHOTO_BACKGROUND_IMAGE.test(code)) {
		return `${BACKGROUND_IMAGE_BASE_URL}/${code}.jpg`;
	}

	return undefined;
};

// The background is a colour, the link of an own image or the code of a predefined image.
const mapBackground = (value: unknown): IntermediateBackground | undefined => {
	const background = toOptionalText(value) ?? DEFAULT_BACKGROUND_IMAGE;
	if (background.startsWith('#')) {
		return { color: background };
	}

	const imageUrl = background.startsWith('https://') ? background : toBackgroundImageUrl(background);
	const mappedBackground = imageUrl === undefined ? undefined : { imageUrl };

	return mappedBackground;
};

const mapTags = (value: unknown): string[] | undefined => {
	const tags = toText(value)
		.split(TAG_SEPARATOR)
		.filter((tag) => tag !== '');
	const tagsOrNone = tags.length > 0 ? tags : undefined;

	return tagsOrNone;
};

// A map of a format that is not known is mapped as a pinboard, which is the default format of Edumaps. ADR 0015
// says what a source maps.
export const mapEdumapsExport = (edumapsExport: EdumapsExport, source: BoardImportSource): IntermediateBoard => {
	const { mapdata } = edumapsExport;
	const mapLayout = findMapLayout(edumapsExport);
	const { sections, annotations = [] } = (mapLayout ?? mapColumnLayout)(edumapsExport);

	const board: IntermediateBoard = {
		version: 1,
		// The model does not hold the content of the export file.
		source: { type: source.type },
		title: edumapsExport.title,
		description: toText(mapdata.subtitle),
		tags: mapTags(mapdata.tags),
		background: mapBackground(mapdata.mapbg),
		fontFamily: FONTS[toNumber(mapdata.mapfont)] ?? DEFAULT_FONT,
		sections,
	};
	if (annotations.length > 0) {
		board.annotations = annotations;
	}
	if (mapLayout === undefined) {
		board.layoutNotKnown = true;
	}

	return board;
};
