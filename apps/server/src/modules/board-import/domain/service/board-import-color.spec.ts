import {
	blendOver,
	createColorPaletteEntry,
	findNearestPaletteValue,
	findPaletteValueWithNearestHue,
	getChroma,
	getHue,
	isVisibleCssColor,
	parseCssColor,
	toLabColor,
	toVisibleColor,
} from './board-import-color';

describe('board-import-color', () => {
	describe(parseCssColor.name, () => {
		it.each([
			['#ff8000', { red: 255, green: 128, blue: 0, alpha: 1 }],
			['#F80', { red: 255, green: 136, blue: 0, alpha: 1 }],
			['#ff800000', { red: 255, green: 128, blue: 0, alpha: 0 }],
			['#f800', { red: 255, green: 136, blue: 0, alpha: 0 }],
			['rgb(255, 128, 0)', { red: 255, green: 128, blue: 0, alpha: 1 }],
			['rgb(255 128 0 / 50%)', { red: 255, green: 128, blue: 0, alpha: 0.5 }],
			['RGBA(300, -5, 0, 0.5)', { red: 255, green: 0, blue: 0, alpha: 0.5 }],
			['rgb(100%, 0%, 50%)', { red: 255, green: 0, blue: 127, alpha: 1 }],
			['hsl(0, 100%, 50%)', { red: 255, green: 0, blue: 0, alpha: 1 }],
			[' Red ', { red: 255, green: 0, blue: 0, alpha: 1 }],
			['transparent', { red: 0, green: 0, blue: 0, alpha: 0 }],
		])('should read %s', (value, expectedColor) => {
			const color = parseCssColor(value);

			expect(color).toEqual(expectedColor);
		});

		it.each(['', '#ff', '#ff800', '#gggggg', 'rgb(1, 2)', 'rgb(a, b, c)', 'var(--main)', 'constructor'])(
			'should give undefined for %p',
			(value) => {
				const color = parseCssColor(value);

				expect(color).toBeUndefined();
			}
		);
	});

	describe(toVisibleColor.name, () => {
		it('should read a visible colour', () => {
			const color = toVisibleColor('#ff800080');

			expect(color).toEqual({ red: 255, green: 128, blue: 0, alpha: expect.closeTo(0.5, 2) });
		});

		it.each([undefined, '', 'not a colour', '#ff800000', 'transparent'])('should give undefined for %p', (value) => {
			const color = toVisibleColor(value);

			expect(color).toBeUndefined();
		});
	});

	describe(isVisibleCssColor.name, () => {
		it.each([
			['#ff8000', true],
			['#ff800000', false],
			['not a colour', false],
			[undefined, false],
		])('should give for %p the result %p', (value, expected) => {
			const isVisible = isVisibleCssColor(value);

			expect(isVisible).toBe(expected);
		});
	});

	describe(blendOver.name, () => {
		it.each([
			[
				{ red: 255, green: 0, blue: 0, alpha: 1 },
				{ red: 255, green: 0, blue: 0, alpha: 1 },
			],
			[
				{ red: 255, green: 0, blue: 0, alpha: 0 },
				{ red: 0, green: 0, blue: 255, alpha: 1 },
			],
			[
				{ red: 255, green: 0, blue: 0, alpha: 0.5 },
				{ red: 127.5, green: 0, blue: 127.5, alpha: 1 },
			],
		])('should blend %o over blue to %o', (color, expectedColor) => {
			const blue = { red: 0, green: 0, blue: 255, alpha: 1 };

			const result = blendOver(color, blue);

			expect(result).toEqual(expectedColor);
		});
	});

	describe(toLabColor.name, () => {
		it.each([
			['#ffffff', { lightness: 100, a: 0, b: 0 }],
			['#000000', { lightness: 0, a: 0, b: 0 }],
			['#ff0000', { lightness: 53.24, a: 80.09, b: 67.2 }],
			['#0000ff', { lightness: 32.3, a: 79.19, b: -107.86 }],
		])('should convert %s', (value, expectedColor) => {
			const rgbColor = parseCssColor(value);
			if (rgbColor === undefined) {
				throw new Error(`The colour ${value} is not readable.`);
			}

			const color = toLabColor(rgbColor);

			expect(color.lightness).toBeCloseTo(expectedColor.lightness, 1);
			expect(color.a).toBeCloseTo(expectedColor.a, 1);
			expect(color.b).toBeCloseTo(expectedColor.b, 1);
		});
	});

	describe(getChroma.name, () => {
		it('should give a small value for a grey and a large value for a strong colour', () => {
			const grey = createColorPaletteEntry('grey', '#808080').lab;
			const red = createColorPaletteEntry('red', '#ff0000').lab;

			expect(getChroma(grey)).toBeLessThan(1);
			expect(getChroma(red)).toBeGreaterThan(100);
		});
	});

	describe(getHue.name, () => {
		it.each([
			['#ff0000', 0],
			['#ffff00', 60],
			['#00ff00', 120],
			['#0000ff', 240],
			['#ff00ff', 300],
			['#808080', 0],
		])('should give the angle of %s', (value, expectedHue) => {
			const { hue } = createColorPaletteEntry(value, value);

			expect(hue).toBeCloseTo(expectedHue);
		});
	});

	describe(createColorPaletteEntry.name, () => {
		it('should throw when the colour is not readable', () => {
			expect(() => createColorPaletteEntry('value', 'no colour')).toThrow();
		});
	});

	describe(findNearestPaletteValue.name, () => {
		describe('when several entries have the same value', () => {
			const setup = () => {
				const palette = [
					createColorPaletteEntry('red', '#ffcdd2'),
					createColorPaletteEntry('red', '#b71c1c'),
					createColorPaletteEntry('blue', '#bbdefb'),
					createColorPaletteEntry('blue', '#0d47a1'),
				];

				return { palette };
			};

			it.each([
				['#ff0000', 'red'],
				['#ffe0e0', 'red'],
				['#000080', 'blue'],
				['#d0e8ff', 'blue'],
			])('should give the value of the nearest entry for %s', (value, expectedValue) => {
				const { palette } = setup();
				const color = createColorPaletteEntry(value, value).lab;

				const nearest = findNearestPaletteValue(color, palette);

				expect(nearest).toBe(expectedValue);
			});
		});

		describe('when the palette is empty', () => {
			it('should give undefined', () => {
				const color = createColorPaletteEntry('red', '#ff0000').lab;

				const nearest = findNearestPaletteValue(color, []);

				expect(nearest).toBeUndefined();
			});
		});
	});

	describe(findPaletteValueWithNearestHue.name, () => {
		describe('when the palette has one dark entry for each value', () => {
			const setup = () => {
				const palette = [
					createColorPaletteEntry('red', '#af1b1b'),
					createColorPaletteEntry('green', '#1b5e20'),
					createColorPaletteEntry('blue', '#0d47a1'),
				];

				return { palette };
			};

			it.each([
				['#ffcdd2', 'red'],
				['#ff00aa', 'red'],
				['#00ff00', 'green'],
				['#0000ff', 'blue'],
			])('should give the value with the nearest hue for %s', (value, expectedValue) => {
				const { palette } = setup();
				const { hue } = createColorPaletteEntry(value, value);

				const nearest = findPaletteValueWithNearestHue(hue, palette);

				expect(nearest).toBe(expectedValue);
			});
		});
	});
});
