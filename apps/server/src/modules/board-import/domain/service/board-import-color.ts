import Color from 'color';
import { minBy } from 'lodash';

export interface RgbColor {
	red: number;
	green: number;
	blue: number;
	// 0 is transparent, 1 is opaque.
	alpha: number;
}

// A colour in the CIE-Lab colour space. The distance of two colours there is near to the difference that a person sees.
export interface LabColor {
	lightness: number;
	a: number;
	b: number;
}

// Several entries can have the same value, so that a value can have more than one colour that leads to it.
export interface ColorPaletteEntry<T> {
	value: T;
	lab: LabColor;
}

const toColor = (color: RgbColor): ReturnType<typeof Color> => Color.rgb(color.red, color.green, color.blue);

// Reads a colour of CSS or of an HTML attribute.
export const parseCssColor = (value: string): RgbColor | undefined => {
	try {
		const parsed = Color(value.trim().toLowerCase()).rgb();
		const [red, green, blue] = parsed.array();
		const color: RgbColor = { red, green, blue, alpha: parsed.alpha() };

		return color;
	} catch {
		return undefined;
	}
};

// The alpha value is not used.
export const toLabColor = (color: RgbColor): LabColor => {
	const [lightness, a, b] = toColor(color).lab().array();
	const lab: LabColor = { lightness, a, b };

	return lab;
};

export const createColorPaletteEntry = <T>(value: T, cssColor: string): ColorPaletteEntry<T> => {
	const color = parseCssColor(cssColor);
	if (color === undefined) {
		throw new Error(`The palette colour ${cssColor} is not readable.`);
	}
	const entry: ColorPaletteEntry<T> = { value, lab: toLabColor(color) };

	return entry;
};

const getDistance = (first: LabColor, second: LabColor): number =>
	Math.hypot(first.lightness - second.lightness, first.a - second.a, first.b - second.b);

// Gives the value of the entry with the smallest distance in CIE-Lab, or undefined for an empty palette.
// For a good result the palette needs entries of different lightness for each value.
export const findNearestPaletteValue = <T>(color: LabColor, palette: ColorPaletteEntry<T>[]): T | undefined =>
	minBy(palette, (entry) => getDistance(color, entry.lab))?.value;
