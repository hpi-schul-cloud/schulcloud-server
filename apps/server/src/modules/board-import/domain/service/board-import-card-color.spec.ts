import { PlannedCardColor } from '../type';
import { toCardColor } from './board-import-card-color';
import { parseCssColor, type RgbColor } from './board-import-color';

describe('toCardColor', () => {
	const toRgbColor = (hexColor: string): RgbColor => {
		const color = parseCssColor(hexColor);
		if (color === undefined) {
			throw new Error(`The colour ${hexColor} is not readable.`);
		}

		return color;
	};

	describe('when the colour is a shade of a card colour', () => {
		it.each([
			['#4caf50', PlannedCardColor.GREEN],
			['#2196f3', PlannedCardColor.BLUE],
			['#9c27b0', PlannedCardColor.PURPLE],
			['#9e9e9e', PlannedCardColor.GREY],
			['#e8f5e9', PlannedCardColor.GREEN],
			['#1a237e', PlannedCardColor.INDIGO],
		])('should give for %s the card colour %s', (hexColor, expectedColor) => {
			const result = toCardColor(toRgbColor(hexColor));

			expect(result).toBe(expectedColor);
		});
	});

	describe('when the colour is the base shade of a colour that the colour picker does not offer', () => {
		// Red, yellow, orange, teal, lime, brown, deep purple and light blue in the colour set of Vuetify.
		it.each(['#f44336', '#ffeb3b', '#ff9800', '#009688', '#cddc39', '#795548', '#673ab7', '#03a9f4'])(
			'should give for %s a colour of the colour picker',
			(hexColor) => {
				const result = toCardColor(toRgbColor(hexColor));

				expect(Object.values(PlannedCardColor)).toContain(result);
			}
		);
	});

	describe('when the colour is between two card colours', () => {
		it.each([
			['#dd3c3c', PlannedCardColor.DEEP_ORANGE],
			['#00ff00', PlannedCardColor.LIGHT_GREEN],
			['#000000', PlannedCardColor.GREY],
		])('should give for %s the nearest card colour %s', (hexColor, expectedColor) => {
			const result = toCardColor(toRgbColor(hexColor));

			expect(result).toBe(expectedColor);
		});
	});

	describe('when the colour is white or almost white', () => {
		it.each(['#ffffff', '#fefefe', '#fafafa', '#f0f0f0', '#f0f8f4'])('should give no colour for %s', (hexColor) => {
			const result = toCardColor(toRgbColor(hexColor));

			expect(result).toBeUndefined();
		});
	});

	describe('when the colour is light but not almost white', () => {
		it.each([
			['#efefef', PlannedCardColor.GREY],
			['#f0fff0', PlannedCardColor.LIGHT_GREEN],
		])('should give for %s the card colour %s', (hexColor, expectedColor) => {
			const result = toCardColor(toRgbColor(hexColor));

			expect(result).toBe(expectedColor);
		});
	});

	describe('when the colour is transparent', () => {
		it('should give no colour', () => {
			const result = toCardColor(toRgbColor('transparent'));

			expect(result).toBeUndefined();
		});
	});

	describe('when the colour is semi-transparent', () => {
		it('should give the card colour of the colour that it shows on white', () => {
			const result = toCardColor(toRgbColor('rgba(33, 150, 243, 0.5)'));

			expect(result).toBe(PlannedCardColor.BLUE);
		});

		it('should give no colour when the colour is almost white on white', () => {
			const result = toCardColor(toRgbColor('rgba(255, 0, 0, 0.02)'));

			expect(result).toBeUndefined();
		});
	});
});
