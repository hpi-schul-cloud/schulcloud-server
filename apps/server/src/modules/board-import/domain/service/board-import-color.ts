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
	hue: number;
}

export const WHITE: RgbColor = { red: 255, green: 255, blue: 255, alpha: 1 };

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

// Gives undefined for a missing colour, an unreadable colour and a colour that is fully transparent.
export const toVisibleColor = (value: string | undefined): RgbColor | undefined => {
	const color = value === undefined ? undefined : parseCssColor(value);
	const visibleColor = color === undefined || color.alpha === 0 ? undefined : color;

	return visibleColor;
};

export const isVisibleCssColor = (value: string | undefined): boolean => toVisibleColor(value) !== undefined;

// Gives the opaque colour that a person sees when the colour lies on the opaque background.
export const blendOver = (color: RgbColor, background: RgbColor): RgbColor => {
	const blendChannel = (channel: number, backgroundChannel: number): number =>
		channel * color.alpha + backgroundChannel * (1 - color.alpha);
	const blended: RgbColor = {
		red: blendChannel(color.red, background.red),
		green: blendChannel(color.green, background.green),
		blue: blendChannel(color.blue, background.blue),
		alpha: 1,
	};

	return blended;
};

// The alpha value is not used.
export const toLabColor = (color: RgbColor): LabColor => {
	const [lightness, a, b] = toColor(color).lab().array();
	const lab: LabColor = { lightness, a, b };

	return lab;
};

// 0 is a grey, black or white. A larger value is a stronger colour.
export const getChroma = (color: LabColor): number => Math.hypot(color.a, color.b);

// The angle of the colour on the colour wheel of RGB, from 0 to 360. It has no meaning for a grey.
// The hue of CIE-Lab is not used, because there a pure blue is nearer to purple than to other blues.
export const getHue = (color: RgbColor): number => toColor(color).hue();

export const createColorPaletteEntry = <T>(value: T, cssColor: string): ColorPaletteEntry<T> => {
	const color = parseCssColor(cssColor);
	if (color === undefined) {
		throw new Error(`The palette colour ${cssColor} is not readable.`);
	}
	const entry: ColorPaletteEntry<T> = { value, lab: toLabColor(color), hue: getHue(color) };

	return entry;
};

const getDistance = (first: LabColor, second: LabColor): number =>
	Math.hypot(first.lightness - second.lightness, first.a - second.a, first.b - second.b);

const getHueDistance = (first: number, second: number): number => {
	const difference = Math.abs(first - second);
	const distance = Math.min(difference, 360 - difference);

	return distance;
};

// Gives the value of the entry with the smallest distance in CIE-Lab, or undefined for an empty palette.
// For a good result the palette needs entries of different lightness for each value.
export const findNearestPaletteValue = <T>(color: LabColor, palette: ColorPaletteEntry<T>[]): T | undefined =>
	minBy(palette, (entry) => getDistance(color, entry.lab))?.value;

// Gives the value of the entry with the nearest hue, or undefined for an empty palette. The lightness and the
// strength of the colour are not compared, so a palette with one entry for each value is sufficient.
export const findPaletteValueWithNearestHue = <T>(hue: number, palette: ColorPaletteEntry<T>[]): T | undefined =>
	minBy(palette, (entry) => getHueDistance(hue, entry.hue))?.value;
