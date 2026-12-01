import {
	blendOver,
	type ColorPaletteEntry,
	createColorPaletteEntry,
	findPaletteValueWithNearestHue,
	getChroma,
	getHue,
	type LabColor,
	parseCssColor,
	toLabColor,
	WHITE,
} from './board-import-color';
import { EDITOR_BACKGROUND_COLORS, EDITOR_TEXT_COLORS } from './board-import-editor-formats';

export interface EditorColor {
	// Undefined for text without a colour.
	value?: string;
	isLost: boolean;
}

interface ColorRule {
	palette: ColorPaletteEntry<string>[];
	// Below this chroma the colour is a grey, which the editor does not offer.
	minChroma: number;
	// A grey that is the colour of text without formatting, so that nothing is lost.
	isDefault: (color: LabColor) => boolean;
	// System colours of the browser, as Word writes them.
	defaultKeywords: Set<string>;
}

// Values that keep the colour of the parent element or give no colour.
const NO_OWN_COLOR_VALUES = new Set(['currentcolor', 'inherit', 'initial', 'none', 'revert', 'unset']);

const toPalette = (colors: string[]): ColorPaletteEntry<string>[] =>
	colors.map((color) => createColorPaletteEntry(color, color));

const TEXT_COLOR_RULE: ColorRule = {
	palette: toPalette(EDITOR_TEXT_COLORS),
	minChroma: 15,
	isDefault: (color) => color.lightness < 40,
	defaultKeywords: new Set(['canvastext', 'windowtext']),
};
const BACKGROUND_COLOR_RULE: ColorRule = {
	palette: toPalette(EDITOR_BACKGROUND_COLORS),
	minChroma: 8,
	isDefault: (color) => color.lightness > 90,
	defaultKeywords: new Set(['canvas', 'window']),
};

const toEditorColor = (sourceColor: string, rule: ColorRule): EditorColor => {
	const keyword = sourceColor.trim().toLowerCase();
	if (NO_OWN_COLOR_VALUES.has(keyword) || rule.defaultKeywords.has(keyword)) {
		return { isLost: false };
	}
	const rgbColor = parseCssColor(sourceColor);
	if (rgbColor === undefined) {
		return { isLost: true };
	}
	if (rgbColor.alpha === 0) {
		return { isLost: false };
	}

	const visibleColor = blendOver(rgbColor, WHITE);
	const labColor = toLabColor(visibleColor);
	if (getChroma(labColor) < rule.minChroma) {
		return { isLost: !rule.isDefault(labColor) };
	}

	// The colours of the editor are all dark for text and all light for the background. A source colour of
	// another lightness is nearer to a wrong colour in the full distance, so only the hue is compared.
	const editorColor: EditorColor = {
		value: findPaletteValueWithNearestHue(getHue(visibleColor), rule.palette),
		isLost: false,
	};

	return editorColor;
};

export const toEditorTextColor = (sourceColor: string): EditorColor => toEditorColor(sourceColor, TEXT_COLOR_RULE);

export const toEditorBackgroundColor = (sourceColor: string): EditorColor =>
	toEditorColor(sourceColor, BACKGROUND_COLOR_RULE);
