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
}

// Values that keep the colour of the parent element or give no colour.
const NO_OWN_COLOR_VALUES = new Set(['currentcolor', 'inherit', 'initial', 'none', 'revert', 'unset']);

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

const toEditorColor = (sourceColor: string, rule: ColorRule): EditorColor => {
	if (NO_OWN_COLOR_VALUES.has(sourceColor.trim().toLowerCase())) {
		return { isLost: false };
	}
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

export const toEditorTextColor = (sourceColor: string): EditorColor => toEditorColor(sourceColor, TEXT_COLOR_RULE);

export const toEditorBackgroundColor = (sourceColor: string): EditorColor =>
	toEditorColor(sourceColor, BACKGROUND_COLOR_RULE);
