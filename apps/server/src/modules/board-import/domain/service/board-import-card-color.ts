import { PlannedCardColor } from '../type';
import {
	blendOver,
	type ColorPaletteEntry,
	createColorPaletteEntry,
	findNearestPaletteValue,
	type RgbColor,
	toLabColor,
	WHITE,
} from './board-import-color';

// The shades of each card colour in the colour set of Vuetify, from light to dark. The client shows a card in a light
// shade of its colour, and a source can have each shade. With all shades, a light and a dark colour of the source lead
// to the card colour with the nearest hue. The two lightest shades of grey are not in the list, because they are
// almost white.
const CARD_COLOR_SHADES: Record<PlannedCardColor, string[]> = {
	[PlannedCardColor.LIGHT_GREEN]: [
		'#f1f8e9',
		'#dcedc8',
		'#c5e1a5',
		'#aed581',
		'#9ccc65',
		'#8bc34a',
		'#7cb342',
		'#689f38',
		'#558b2f',
		'#33691e',
	],
	[PlannedCardColor.GREEN]: [
		'#e8f5e9',
		'#c8e6c9',
		'#a5d6a7',
		'#81c784',
		'#66bb6a',
		'#4caf50',
		'#43a047',
		'#388e3c',
		'#2e7d32',
		'#1b5e20',
	],
	[PlannedCardColor.CYAN]: [
		'#e0f7fa',
		'#b2ebf2',
		'#80deea',
		'#4dd0e1',
		'#26c6da',
		'#00bcd4',
		'#00acc1',
		'#0097a7',
		'#00838f',
		'#006064',
	],
	[PlannedCardColor.BLUE]: [
		'#e3f2fd',
		'#bbdefb',
		'#90caf9',
		'#64b5f6',
		'#42a5f5',
		'#2196f3',
		'#1e88e5',
		'#1976d2',
		'#1565c0',
		'#0d47a1',
	],
	[PlannedCardColor.INDIGO]: [
		'#e8eaf6',
		'#c5cae9',
		'#9fa8da',
		'#7986cb',
		'#5c6bc0',
		'#3f51b5',
		'#3949ab',
		'#303f9f',
		'#283593',
		'#1a237e',
	],
	[PlannedCardColor.PURPLE]: [
		'#f3e5f5',
		'#e1bee7',
		'#ce93d8',
		'#ba68c8',
		'#ab47bc',
		'#9c27b0',
		'#8e24aa',
		'#7b1fa2',
		'#6a1b9a',
		'#4a148c',
	],
	[PlannedCardColor.PINK]: [
		'#fce4ec',
		'#f8bbd0',
		'#f48fb1',
		'#f06292',
		'#ec407a',
		'#e91e63',
		'#d81b60',
		'#c2185b',
		'#ad1457',
		'#880e4f',
	],
	[PlannedCardColor.DEEP_ORANGE]: [
		'#fbe9e7',
		'#ffccbc',
		'#ffab91',
		'#ff8a65',
		'#ff7043',
		'#ff5722',
		'#f4511e',
		'#e64a19',
		'#d84315',
		'#bf360c',
	],
	[PlannedCardColor.AMBER]: [
		'#fff8e1',
		'#ffecb3',
		'#ffe082',
		'#ffd54f',
		'#ffca28',
		'#ffc107',
		'#ffb300',
		'#ffa000',
		'#ff8f00',
		'#ff6f00',
	],
	[PlannedCardColor.BLUE_GREY]: [
		'#eceff1',
		'#cfd8dc',
		'#b0bec5',
		'#90a4ae',
		'#78909c',
		'#607d8b',
		'#546e7a',
		'#455a64',
		'#37474f',
		'#263238',
	],
	[PlannedCardColor.GREY]: ['#eeeeee', '#e0e0e0', '#bdbdbd', '#9e9e9e', '#757575', '#616161', '#424242', '#212121'],
};

const CARD_COLOR_PALETTE: ColorPaletteEntry<PlannedCardColor>[] = Object.values(PlannedCardColor).flatMap((cardColor) =>
	CARD_COLOR_SHADES[cardColor].map((shade) => createColorPaletteEntry(cardColor, shade))
);

const ALMOST_WHITE_MIN_CHANNEL = 240;
const ALMOST_WHITE_MAX_CHANNEL_RANGE = 8;

// The board has no white card colour. The nearest card colour would show a white card of the source as a grey card.
const isAlmostWhite = (color: RgbColor): boolean => {
	const channels = [color.red, color.green, color.blue];
	const minChannel = Math.min(...channels);
	const isAlmostWhite =
		minChannel >= ALMOST_WHITE_MIN_CHANNEL && Math.max(...channels) - minChannel <= ALMOST_WHITE_MAX_CHANNEL_RANGE;

	return isAlmostWhite;
};

// A colour that is not opaque is compared as it looks on a white page.
export const toCardColor = (sourceColor: RgbColor): PlannedCardColor | undefined => {
	const visibleColor = blendOver(sourceColor, WHITE);
	if (isAlmostWhite(visibleColor)) {
		return undefined;
	}

	const cardColor = findNearestPaletteValue(toLabColor(visibleColor), CARD_COLOR_PALETTE);

	return cardColor;
};
