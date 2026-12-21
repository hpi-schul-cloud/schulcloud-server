import { readEdumapsFixture } from '../../testing';
import { EdumapsExportError, isEdumapsExportError, parseEdumapsExport } from './edumaps-export';

describe('edumaps-export', () => {
	const fixtureTitle = 'Testboard';

	describe('parseEdumapsExport', () => {
		describe('when the content is an export of the format version 3', () => {
			it('should return the title, the data of the map and the columns', () => {
				const content = readEdumapsFixture('export-pinboard.json');

				const result = parseEdumapsExport(content);

				expect(result).toEqual({
					title: fixtureTitle,
					mapdata: expect.objectContaining({ title: fixtureTitle, mapformat: '0' }),
					paths: expect.arrayContaining([expect.objectContaining({ title: 'Unsupported stuff' })]),
					arrows: [],
					labels: [],
				});
				expect(result).toHaveProperty('paths.length', 4);
			});
		});

		describe('when the export has arrows and labels', () => {
			it('should return the arrows and labels that are objects', () => {
				const arrow = { position: '0 0 50 50' };
				const label = { position: '0 0 50 50', content: 'Label' };
				const content = JSON.stringify({
					formatversion: 3,
					mapdata: { title: fixtureTitle },
					arrows: [arrow, 'not an arrow'],
					labels: [null, label],
				});

				const result = parseEdumapsExport(content);

				expect(result).toMatchObject({ arrows: [arrow], labels: [label] });
			});
		});

		describe('when the export is the sticker wall of the test boards', () => {
			it('should return its arrow', () => {
				const content = readEdumapsFixture('export-sticker-wall.json');

				const result = parseEdumapsExport(content);

				expect(result).toHaveProperty('arrows.length', 1);
				expect(result).toHaveProperty('labels', []);
			});
		});

		describe('when the content is an export of a supported format version', () => {
			it.each([2, 3])('should return the title of the map for the format version %d', (formatversion) => {
				const title = 'Map';
				const content = JSON.stringify({ formatversion, mapdata: { title } });

				const result = parseEdumapsExport(content);

				expect(result).toEqual({ title, mapdata: { title }, paths: [], arrows: [], labels: [] });
			});
		});

		describe('when the export has fields that the import does not know', () => {
			const setup = () => {
				const title = 'Map with other fields';
				const content = JSON.stringify({
					formatversion: 2,
					unknownField: { nested: [1, 2, 3] },
					mapdata: { title, unknownMapField: null },
					paths: 'not a list',
				});

				return { title, content };
			};

			it('should return the title of the map and no columns', () => {
				const { title, content } = setup();

				const result = parseEdumapsExport(content);

				expect(result).toEqual({
					title,
					mapdata: { title, unknownMapField: null },
					paths: [],
					arrows: [],
					labels: [],
				});
			});
		});

		describe('when the content is not JSON', () => {
			it.each(['', 'not json', '<html></html>', '{"formatversion":2,'])(
				'should return "not JSON" for "%s"',
				(content) => {
					const result = parseEdumapsExport(content);

					expect(result).toEqual(EdumapsExportError.NOT_JSON);
				}
			);
		});

		describe('when the content is JSON but not an object', () => {
			it.each(['[]', '"x"', '2', 'true', 'null', '[{"formatversion":2,"mapdata":{"title":"x"}}]'])(
				'should return "format version not supported" for "%s"',
				(content) => {
					const result = parseEdumapsExport(content);

					expect(result).toEqual(EdumapsExportError.FORMAT_VERSION_NOT_SUPPORTED);
				}
			);
		});

		describe('when the format version is not supported', () => {
			it.each([
				{ formatversion: 1, mapdata: { title: 'x' } },
				{ formatversion: 4, mapdata: { title: 'x' } },
				{ formatversion: '2', mapdata: { title: 'x' } },
				{ formatversion: null, mapdata: { title: 'x' } },
				{ mapdata: { title: 'x' } },
				{},
			])('should return "format version not supported" for %j', (json) => {
				const result = parseEdumapsExport(JSON.stringify(json));

				expect(result).toEqual(EdumapsExportError.FORMAT_VERSION_NOT_SUPPORTED);
			});
		});

		describe('when the export has no map with a title', () => {
			it.each([
				{ formatversion: 2 },
				{ formatversion: 2, mapdata: null },
				{ formatversion: 2, mapdata: 'x' },
				{ formatversion: 2, mapdata: [{ title: 'x' }] },
				{ formatversion: 2, mapdata: {} },
				{ formatversion: 2, mapdata: { title: null } },
				{ formatversion: 2, mapdata: { title: '' } },
				{ formatversion: 2, mapdata: { title: '   ' } },
				{ formatversion: 2, mapdata: { title: 5 } },
				{ formatversion: 2, mapdata: { title: ['x'] } },
				{ formatversion: 2, mapdata: { title: { text: 'x' } } },
			])('should return "map title missing" for %j', (json) => {
				const result = parseEdumapsExport(JSON.stringify(json));

				expect(result).toEqual(EdumapsExportError.MAP_TITLE_MISSING);
			});
		});
	});

	describe('isEdumapsExportError', () => {
		describe('when the result is an export', () => {
			it('should return false', () => {
				const result = isEdumapsExportError({ title: fixtureTitle, mapdata: {}, paths: [], arrows: [], labels: [] });

				expect(result).toBe(false);
			});
		});

		describe('when the result is an error', () => {
			it.each(Object.values(EdumapsExportError))('should return true for "%s"', (error) => {
				const result = isEdumapsExportError(error);

				expect(result).toBe(true);
			});
		});
	});
});
