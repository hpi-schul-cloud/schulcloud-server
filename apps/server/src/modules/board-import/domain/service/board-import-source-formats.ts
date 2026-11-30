import {
	type ColorPaletteEntry,
	createColorPaletteEntry,
	findPaletteValueWithNearestHue,
	getChroma,
	getHue,
	type LabColor,
	parseCssColor,
	toLabColor,
} from './board-import-color';
import {
	EDITOR_BACKGROUND_COLORS,
	EDITOR_FIRST_HEADING,
	EDITOR_NEXT_HEADING,
	EDITOR_TEXT_COLORS,
} from './board-import-editor-formats';
import { toSafeLinkUrl } from './board-import-link-url';

// The inline formats of the editor that a piece of text can have.
export interface Marks {
	isBold: boolean;
	isItalic: boolean;
	isUnderlined: boolean;
	isStruckThrough: boolean;
	isSubscript: boolean;
	isSuperscript: boolean;
	color?: string;
	backgroundColor?: string;
	href?: string;
}

export interface SourceFormatElement {
	name: string;
	attribs: Record<string, string | undefined>;
}

export interface ElementMarks {
	marks: Marks;
	// The element has a format that the editor does not offer.
	hasLostFormatting: boolean;
}

export interface HeadingTags {
	// The tag of the editor for each heading tag of the source.
	tags: Map<string, string>;
	hasLostFormatting: boolean;
}

interface ColorRule {
	palette: ColorPaletteEntry<string>[];
	// Below this chroma the colour is a grey, which the editor does not offer.
	minChroma: number;
	// A grey that is the colour of text without formatting, so that nothing is lost.
	isDefault: (color: LabColor) => boolean;
}

interface EditorColor {
	// Undefined for text without a colour.
	value?: string;
	isLost: boolean;
}

const toPalette = (colors: string[]): ColorPaletteEntry<string>[] =>
	colors.map((color) => createColorPaletteEntry(color, color));

const TEXT_COLOR_RULE: ColorRule = {
	palette: toPalette(EDITOR_TEXT_COLORS),
	minChroma: 15,
	isDefault: (color) => color.lightness < 40,
};
const BACKGROUND_COLOR_RULE: ColorRule = {
	palette: toPalette(EDITOR_BACKGROUND_COLORS),
	minChroma: 8,
	isDefault: (color) => color.lightness > 90,
};
const MARK_COLOR = '#ffff00';

const TAG_MARKS = new Map<string, 'isBold' | 'isItalic' | 'isUnderlined' | 'isStruckThrough'>([
	['b', 'isBold'],
	['strong', 'isBold'],
	['i', 'isItalic'],
	['em', 'isItalic'],
	['u', 'isUnderlined'],
	['ins', 'isUnderlined'],
	['s', 'isStruckThrough'],
	['strike', 'isStruckThrough'],
	['del', 'isStruckThrough'],
]);
const FIXED_WIDTH_ELEMENTS = new Set(['code', 'kbd', 'samp', 'tt']);
const FONT_SIZE_ELEMENTS = new Set(['big', 'small']);
const LOST_ALIGNMENTS = new Set(['center', 'end', 'justify', 'right']);
const LOST_STYLES = ['font-family', 'font-size'];
const BOLD_FONT_WEIGHT = 600;

export const NO_MARKS: Marks = {
	isBold: false,
	isItalic: false,
	isUnderlined: false,
	isStruckThrough: false,
	isSubscript: false,
	isSuperscript: false,
};

const parseStyle = (style: string | undefined): Map<string, string> => {
	const declarations = new Map<string, string>();
	for (const declaration of (style ?? '').split(';')) {
		const separator = declaration.indexOf(':');
		if (separator > 0) {
			const name = declaration.slice(0, separator).trim().toLowerCase();
			const value = declaration
				.slice(separator + 1)
				.trim()
				.toLowerCase();
			declarations.set(name, value);
		}
	}

	return declarations;
};

const toEditorColor = (sourceColor: string, rule: ColorRule): EditorColor => {
	const rgbColor = parseCssColor(sourceColor);
	if (rgbColor === undefined) {
		return { isLost: true };
	}
	if (rgbColor.alpha === 0) {
		return { isLost: false };
	}

	const labColor = toLabColor(rgbColor);
	if (getChroma(labColor) < rule.minChroma) {
		return { isLost: !rule.isDefault(labColor) };
	}

	// The colours of the editor are all dark for text and all light for the background. A source colour of
	// another lightness is nearer to a wrong colour in the full distance, so only the hue is compared.
	const editorColor: EditorColor = {
		value: findPaletteValueWithNearestHue(getHue(rgbColor), rule.palette),
		isLost: false,
	};

	return editorColor;
};

const setColor = (
	result: ElementMarks,
	key: 'color' | 'backgroundColor',
	sourceColor: string,
	rule: ColorRule
): void => {
	const color = toEditorColor(sourceColor, rule);
	result.marks[key] = color.value;
	result.hasLostFormatting ||= color.isLost;
};

const readTag = (element: SourceFormatElement, result: ElementMarks): void => {
	const { name, attribs } = element;
	const { marks } = result;
	const tagMark = TAG_MARKS.get(name);
	if (tagMark !== undefined) {
		marks[tagMark] = true;
	} else if (name === 'sub' || name === 'sup') {
		marks.isSubscript = name === 'sub';
		marks.isSuperscript = name === 'sup';
	} else if (name === 'a') {
		marks.href = toSafeLinkUrl(attribs.href ?? '');
	} else if (name === 'mark') {
		setColor(result, 'backgroundColor', MARK_COLOR, BACKGROUND_COLOR_RULE);
	} else if (name === 'font') {
		if (attribs.color !== undefined) {
			setColor(result, 'color', attribs.color, TEXT_COLOR_RULE);
		}
		result.hasLostFormatting ||= attribs.face !== undefined || attribs.size !== undefined;
	} else if (FIXED_WIDTH_ELEMENTS.has(name) || FONT_SIZE_ELEMENTS.has(name) || name === 'center') {
		result.hasLostFormatting = true;
	}

	result.hasLostFormatting ||= LOST_ALIGNMENTS.has((attribs.align ?? '').toLowerCase());
};

const readStyle = (style: Map<string, string>, result: ElementMarks): void => {
	const { marks } = result;
	const fontWeight = style.get('font-weight');
	if (fontWeight !== undefined) {
		const weight = Number.parseInt(fontWeight, 10);
		marks.isBold = Number.isNaN(weight) ? fontWeight.startsWith('bold') : weight >= BOLD_FONT_WEIGHT;
	}

	const fontStyle = style.get('font-style');
	if (fontStyle !== undefined) {
		marks.isItalic = fontStyle.startsWith('italic') || fontStyle.startsWith('oblique');
	}

	const decoration = `${style.get('text-decoration') ?? ''} ${style.get('text-decoration-line') ?? ''}`;
	marks.isUnderlined ||= decoration.includes('underline');
	marks.isStruckThrough ||= decoration.includes('line-through');

	const verticalAlign = style.get('vertical-align');
	if (verticalAlign === 'sub' || verticalAlign === 'super') {
		marks.isSubscript = verticalAlign === 'sub';
		marks.isSuperscript = verticalAlign === 'super';
	}

	const color = style.get('color');
	if (color !== undefined) {
		setColor(result, 'color', color, TEXT_COLOR_RULE);
	}

	const backgroundColor = style.get('background-color') ?? style.get('background');
	if (backgroundColor !== undefined) {
		setColor(result, 'backgroundColor', backgroundColor, BACKGROUND_COLOR_RULE);
	}

	result.hasLostFormatting ||=
		LOST_ALIGNMENTS.has(style.get('text-align') ?? '') || LOST_STYLES.some((lostStyle) => style.has(lostStyle));
};

// Gives the marks of the text in an element. The element gets the marks of its parent and changes them with its
// tag, its attributes and its inline style.
export const readElementMarks = (element: SourceFormatElement, parentMarks: Marks): ElementMarks => {
	const result: ElementMarks = { marks: { ...parentMarks }, hasLostFormatting: false };
	readTag(element, result);
	readStyle(parseStyle(element.attribs.style), result);

	return result;
};

// The editor has two heading levels. The highest level of the source becomes the first one, each other level
// becomes the second one.
export const mapHeadingTags = (sourceTags: string[]): HeadingTags => {
	const sortedTags = [...new Set(sourceTags)].sort((first, second) => first.localeCompare(second));
	const tags = new Map<string, string>();
	for (const [index, tag] of sortedTags.entries()) {
		tags.set(tag, index === 0 ? EDITOR_FIRST_HEADING : EDITOR_NEXT_HEADING);
	}
	const headingTags: HeadingTags = { tags, hasLostFormatting: sortedTags.length > 2 };

	return headingTags;
};
