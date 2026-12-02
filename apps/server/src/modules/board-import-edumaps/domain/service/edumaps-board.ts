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
	IntermediateSectionWidth,
} from '@modules/board-import';
import { escape } from 'lodash';
import { type EdumapsExport, type EdumapsObject, toEdumapsObjects } from './edumaps-export';

const PINBOARD_FORMAT = 0;
const WHOLE_NUMBER = /^\d+$/;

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
const LINE_BREAK = /\r\n|\r|\n/;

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

// In the text of Edumaps, an empty line separates paragraphs and a line break stays a line break. The markup of
// Edumaps is not converted: it stays visible as text.
const toHtml = (content: string): string => {
	const paragraphs: string[][] = [];
	let isNewParagraph = true;
	for (const line of content.split(LINE_BREAK)) {
		if (line.trim() === '') {
			isNewParagraph = true;
		} else if (isNewParagraph) {
			paragraphs.push([line]);
			isNewParagraph = false;
		} else {
			paragraphs.at(-1)?.push(line);
		}
	}
	const html = paragraphs.map((lines) => `<p>${lines.map((line) => escape(line)).join('<br>')}</p>`).join('');

	return html;
};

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

const mapElements = (box: EdumapsObject): IntermediateElement[] => {
	const html = toHtml(toText(box.content));
	const elements: IntermediateElement[] = html === '' ? [] : [{ type: IntermediateElementType.TEXT, html }];

	return elements;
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
		elements: mapElements(box),
	};

	return card;
};

const mapPath = (path: EdumapsObject): IntermediateSection => {
	const flags = toNumber(path.flags);
	const section: IntermediateSection = {
		title: toText(path.title),
		description: toOptionalText(path.annotation),
		color: toOptionalText(path.color),
		width: WIDTHS[toNumber(path.widthmode)],
		...mapVisibility(path, flags, PATH_FLAG_HIDDEN, PATH_FLAG_TITLE_HIDDEN),
		cards: toEdumapsObjects(path.boxes).map(mapBox),
	};

	return section;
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

export const isPinboard = (edumapsExport: EdumapsExport): boolean =>
	toNumber(edumapsExport.mapdata.mapformat) === PINBOARD_FORMAT;

// Throws BoardImportJobRejectedError when the map is not a pinboard. ADR 0015 says what a source maps.
export const mapEdumapsExport = (edumapsExport: EdumapsExport, source: BoardImportSource): IntermediateBoard => {
	const { mapdata } = edumapsExport;
	if (!isPinboard(edumapsExport)) {
		throw new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_BOARD_TYPE_NOT_SUPPORTED);
	}

	const board: IntermediateBoard = {
		version: 1,
		// The model does not hold the content of the export file.
		source: { type: source.type },
		title: edumapsExport.title,
		description: toText(mapdata.subtitle),
		tags: mapTags(mapdata.tags),
		background: mapBackground(mapdata.mapbg),
		fontFamily: FONTS[toNumber(mapdata.mapfont)] ?? DEFAULT_FONT,
		sections: edumapsExport.paths.map(mapPath),
	};

	return board;
};
