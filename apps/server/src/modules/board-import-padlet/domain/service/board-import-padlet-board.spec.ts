import { type BoardImportSource } from '@modules/board-import';
import { BOARD_IMPORT_PADLET_SOURCE_TYPE } from '../../board-import-padlet.constants';
import { readPadletFixture } from '../../testing';
import { hasPadletSections, mapPadletBoard, type PadletBoardData } from './board-import-padlet-board';
import { isJsonObject, type JsonObject, toJsonObjects } from './padlet-json';

describe('mapPadletBoard', () => {
	const source: BoardImportSource = {
		type: BOARD_IMPORT_PADLET_SOURCE_TYPE,
		link: 'https://padlet.com/owner/test-wall-s025kppyrqcsvl7gu4on',
	};

	const readJson = (name: string): JsonObject => {
		const value: unknown = JSON.parse(readPadletFixture(name));

		return isJsonObject(value) ? value : {};
	};

	const readData = (board: string): PadletBoardData => {
		const { wall } = readJson(`starting-state-${board}.json`);
		const data: PadletBoardData = {
			wall: isJsonObject(wall) ? wall : {},
			sections: toJsonObjects(readJson(`sections-${board}.json`).data),
			posts: toJsonObjects(readJson(`posts-${board}.json`).data),
		};

		return data;
	};

	const buildSection = (title: unknown, sortIndex: unknown): JsonObject => {
		return { type: 'wall_section', attributes: { title, sort_index: sortIndex } };
	};

	const buildData = (wall: JsonObject, sections: JsonObject[] = []): PadletBoardData => {
		return { wall, sections, posts: [] };
	};

	const wallWithSections = { title: 'Board', description: '', wish_arrangement: { group_by: 'section' } };

	describe('when the Padlet shows sections', () => {
		const setup = () => {
			const data = readData('shelf');
			const title = 'My supercalifragilisticexpialidocious padlet';
			const sections = [
				{ title: 'Bilders', cards: [] },
				{ title: 'Keine Bilders', cards: [] },
				{ title: 'Leer', cards: [] },
			];

			return { data, title, sections };
		};

		it('should map the title, the description and one section for each section of the Padlet', () => {
			const { data, title, sections } = setup();

			const result = mapPadletBoard(data, source);

			expect(result).toEqual({ version: 1, source, title, description: '', sections });
		});

		it('should copy the source', () => {
			const { data } = setup();

			const result = mapPadletBoard(data, source);

			expect(result.source).not.toBe(source);
		});
	});

	describe('when the Padlet does not show sections', () => {
		const setup = () => {
			const data = readData('grid');
			const title = 'Test Wall';
			const sections = [{ title: '', cards: [] }];

			return { data, title, sections };
		};

		it('should map one section without a title and not use the default section of the Padlet', () => {
			const { data, title, sections } = setup();

			const result = mapPadletBoard(data, source);

			expect(result).toEqual({ version: 1, source, title, description: '', sections });
		});
	});

	describe('when the Padlet has a description', () => {
		const setup = () => {
			const description = 'About this board';
			const data = buildData({ title: 'Board', description });

			return { data, description };
		};

		it('should map the description', () => {
			const { data, description } = setup();

			const result = mapPadletBoard(data, source);

			expect(result.description).toEqual(description);
		});
	});

	describe('when the sections are not in the order of their sort index', () => {
		const setup = () => {
			const data = buildData(wallWithSections, [
				buildSection('third', 30),
				buildSection('first', -10),
				buildSection('second', 20),
			]);
			const titles = ['first', 'second', 'third'];

			return { data, titles };
		};

		it('should sort the sections by the sort index, also when it is negative', () => {
			const { data, titles } = setup();

			const result = mapPadletBoard(data, source);

			expect(result.sections.map((section) => section.title)).toEqual(titles);
		});
	});

	describe('when values of the Padlet have another type than expected', () => {
		const setup = () => {
			const wall = { title: null, description: 5, wish_arrangement: { group_by: 'section' } };
			const data = buildData(wall, [buildSection('with index', 10), buildSection(null, '5'), { type: 'wall_section' }]);
			const emptyText = '';
			const titles = [emptyText, emptyText, 'with index'];

			return { data, titles, emptyText };
		};

		it('should use an empty text and the sort index 0', () => {
			const { data, titles, emptyText } = setup();

			const result = mapPadletBoard(data, source);

			expect(result.title).toEqual(emptyText);
			expect(result.description).toEqual(emptyText);
			expect(result.sections.map((section) => section.title)).toEqual(titles);
		});
	});

	describe('when the Padlet has a view that is not the wall and not the columns', () => {
		const setup = () => {
			const wall = { ...wallWithSections, viz: 'timeline_v2' };
			const data = buildData(wall, [buildSection('first', 1), buildSection('second', 2)]);
			const titles = ['first', 'second'];

			return { data, titles };
		};

		it('should map the sections in the same way', () => {
			const { data, titles } = setup();

			const result = mapPadletBoard(data, source);

			expect(result.sections.map((section) => section.title)).toEqual(titles);
		});
	});
});

describe('hasPadletSections', () => {
	it.each([
		{ name: 'groups the posts by section', wall: { wish_arrangement: { group_by: 'section' } }, expected: true },
		{ name: 'does not group the posts', wall: { wish_arrangement: { group_by: null } }, expected: false },
		{ name: 'has no arrangement', wall: {}, expected: false },
	])('should return $expected when the Padlet $name', ({ wall, expected }) => {
		const result = hasPadletSections(wall);

		expect(result).toEqual(expected);
	});
});
