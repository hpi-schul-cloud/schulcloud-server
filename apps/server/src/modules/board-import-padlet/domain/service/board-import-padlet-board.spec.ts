import {
	BoardImportJobLogReason,
	BoardImportJobRejectedError,
	type BoardImportSource,
	type IntermediateCard,
	IntermediateElementType,
} from '@modules/board-import';
import { BOARD_IMPORT_PADLET_SOURCE_TYPE } from '../../board-import-padlet.constants';
import { readPadletFixture } from '../../testing';
import { checkPadletView, hasPadletSections, mapPadletBoard, type PadletBoardData } from './board-import-padlet-board';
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
		const { wall, constants } = readJson(`starting-state-${board}.json`);
		const data: PadletBoardData = {
			wall: isJsonObject(wall) ? wall : {},
			fonts: toJsonObjects(isJsonObject(constants) ? constants.allFonts : undefined),
			sections: toJsonObjects(readJson(`sections-${board}.json`).data),
			posts: toJsonObjects(readJson(`posts-${board}.json`).data),
		};

		return data;
	};

	const buildSection = (attributes: JsonObject): JsonObject => {
		return { type: 'wall_section', attributes };
	};

	const buildPost = (attributes: JsonObject): JsonObject => {
		return { type: 'wish', attributes };
	};

	const buildData = (wall: JsonObject, sections: JsonObject[] = [], posts: JsonObject[] = []): PadletBoardData => {
		return { wall, fonts: [], sections, posts };
	};

	const wallWithoutSections = { title: 'Board', description: '', viz: 'grid' };
	const wallWithSections = {
		...wallWithoutSections,
		viz: 'shelf',
		wish_arrangement: { group_by: 'section', default_section_id: 2 },
	};

	const buildCard = (title: string, createdAt: string, updatedAt = createdAt): IntermediateCard => {
		return { title, authorId: '1000000001', createdAt, updatedAt, elements: [] };
	};

	const titlesOfCards = (cards: IntermediateCard[]): string[] => cards.map((card) => card.title);

	describe('when the Padlet shows sections', () => {
		const setup = () => {
			const data = readData('shelf');
			const expectedBoard = {
				version: 1,
				source,
				title: 'My supercalifragilisticexpialidocious padlet',
				description: '',
				background: {
					imageUrl:
						'https://elvis.padletcdn.com/1/atat/e_in-u_1773398369/appbR1Qbe0DGnDKkS/tblhZFRy95OZHncLj/recX37Mn8SxqQASZ7/fldJu5JvkUBo8MUFA',
				},
				fontFamily: 'Alps',
				sections: [
					{
						title: 'Bilders',
						cards: [
							buildCard('Falleros', '2026-11-18T10:42:55.594Z'),
							buildCard('Mjamjam', '2026-11-18T10:43:56.314Z'),
						],
					},
					{ title: 'Keine Bilders', cards: [buildCard('FWU', '2026-11-18T10:44:19.977Z')] },
					{ title: 'Leer', cards: [] },
				],
			};

			return { data, expectedBoard };
		};

		it('should map one section for each section of the Padlet, with one card for each post', () => {
			const { data, expectedBoard } = setup();

			const result = mapPadletBoard(data, source);

			expect(result).toEqual(expectedBoard);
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
			const expectedSections = [
				{
					title: '',
					cards: [
						{
							...buildCard('Oopsie', '2026-11-18T10:38:40.824Z'),
							elements: [{ type: IntermediateElementType.TEXT, html: '<p>Oh no!</p>' }],
						},
						buildCard('FWU', '2026-11-18T10:39:04.156Z', '2026-11-18T10:40:04.459Z'),
						buildCard('Bum', '2026-11-18T10:39:58.876Z'),
						buildCard('Grünwald', '2026-11-18T10:40:36.750Z'),
						{
							...buildCard('Red post', '2026-12-02T10:56:34.019Z'),
							color: 'red',
							elements: [
								{ type: IntermediateElementType.TEXT, html: '<p>This is just some basic text with beer 🍻</p>' },
							],
						},
					],
				},
			];

			return { data, expectedSections };
		};

		it('should map one section without a title that has the cards of all posts', () => {
			const { data, expectedSections } = setup();

			const result = mapPadletBoard(data, source);

			expect(result.sections).toEqual(expectedSections);
		});
	});

	describe('when the Padlet has a description', () => {
		const setup = () => {
			const description = 'About this board';
			const data = buildData({ ...wallWithoutSections, description });

			return { data, description };
		};

		it('should map the description', () => {
			const { data, description } = setup();

			const result = mapPadletBoard(data, source);

			expect(result.description).toEqual(description);
		});
	});

	describe('when the sections and posts are not in the order of their sort index', () => {
		const setup = () => {
			const data = buildData(
				wallWithSections,
				[
					buildSection({ id: 3, title: 'third', sort_index: 30 }),
					buildSection({ id: 1, title: 'first', sort_index: -10 }),
					buildSection({ id: 2, title: 'second', sort_index: 20 }),
				],
				[
					buildPost({ subject: 'second', wall_section_id: 1, sort_index: -20 }),
					buildPost({ subject: 'third', wall_section_id: 1, sort_index: -300 }),
					buildPost({ subject: 'first', wall_section_id: 1, sort_index: 10 }),
				]
			);
			const titles = ['first', 'second', 'third'];

			return { data, titles };
		};

		it('should sort the sections by the rising sort index, also when it is negative', () => {
			const { data, titles } = setup();

			const result = mapPadletBoard(data, source);

			expect(result.sections.map((section) => section.title)).toEqual(titles);
		});

		it('should sort the posts by the falling sort index, also when it is negative', () => {
			const { data, titles } = setup();

			const result = mapPadletBoard(data, source);

			expect(titlesOfCards(result.sections[0].cards)).toEqual(titles);
		});
	});

	describe('when a section has a colour', () => {
		const setup = () => {
			const color = 'purple';
			const data = buildData(wallWithSections, [
				buildSection({ id: 1, title: 'with colour', color, sort_index: 1 }),
				buildSection({ id: 2, title: 'without colour', color: null, sort_index: 2 }),
			]);

			return { data, color };
		};

		it('should map the colour, and no colour for a section without one', () => {
			const { data, color } = setup();

			const result = mapPadletBoard(data, source);

			expect(result.sections.map((section) => section.color)).toEqual([color, undefined]);
		});
	});

	describe('when a post names no section of the Padlet', () => {
		const setup = () => {
			const sections = [
				buildSection({ id: 1, title: 'first', sort_index: 1 }),
				buildSection({ id: '2', title: 'default', sort_index: 2 }),
			];
			const posts = [
				buildPost({ subject: 'in first', wall_section_id: 1, sort_index: 3 }),
				buildPost({ subject: 'no section', wall_section_id: null, sort_index: 2 }),
				buildPost({ subject: 'unknown section', wall_section_id: 99, sort_index: 1 }),
			];
			const data = buildData(wallWithSections, sections, posts);
			const dataWithoutDefaultSection = buildData(
				{ ...wallWithSections, wish_arrangement: { group_by: 'section' } },
				[...sections],
				posts
			);
			const titlesOfFirst = ['in first'];
			const titlesWithoutSection = ['no section', 'unknown section'];

			return { data, dataWithoutDefaultSection, titlesOfFirst, titlesWithoutSection };
		};

		it('should put the card into the default section of the Padlet', () => {
			const { data, titlesOfFirst, titlesWithoutSection } = setup();

			const result = mapPadletBoard(data, source);

			expect(titlesOfCards(result.sections[0].cards)).toEqual(titlesOfFirst);
			expect(titlesOfCards(result.sections[1].cards)).toEqual(titlesWithoutSection);
		});

		it('should put the card into the first section when the Padlet names no default section', () => {
			const { dataWithoutDefaultSection, titlesOfFirst, titlesWithoutSection } = setup();

			const result = mapPadletBoard(dataWithoutDefaultSection, source);

			expect(titlesOfCards(result.sections[0].cards)).toEqual([...titlesOfFirst, ...titlesWithoutSection]);
			expect(result.sections[1].cards).toEqual([]);
		});
	});

	describe('when the Padlet shows sections but the data have none', () => {
		const setup = () => {
			const data = buildData(wallWithSections, [], [buildPost({ subject: 'post', wall_section_id: 1 })]);
			const titles = ['post'];

			return { data, titles };
		};

		it('should map one section without a title that has the cards of all posts', () => {
			const { data, titles } = setup();

			const result = mapPadletBoard(data, source);

			expect(result.sections).toHaveLength(1);
			expect(result.sections[0].title).toEqual('');
			expect(titlesOfCards(result.sections[0].cards)).toEqual(titles);
		});
	});

	describe('when a post has no title, no text, no colour, no author and no dates', () => {
		const setup = () => {
			const data = buildData(wallWithoutSections, [], [buildPost({ subject: null, body: ' \n', color: null })]);
			const expectedCard: IntermediateCard = { title: '', elements: [] };

			return { data, expectedCard };
		};

		it('should map a card without a title and without elements', () => {
			const { data, expectedCard } = setup();

			const result = mapPadletBoard(data, source);

			expect(result.sections[0].cards).toEqual([expectedCard]);
		});
	});

	describe('when the Padlet has no background and a font that the data do not name', () => {
		const setup = () => {
			const data = buildData({ ...wallWithoutSections, background: null, font_id: 7 });

			return { data };
		};

		it('should map no background and no font', () => {
			const { data } = setup();

			const result = mapPadletBoard(data, source);

			expect(result.background).toBeUndefined();
			expect(result.fontFamily).toBeUndefined();
		});
	});

	describe('when values of the Padlet have another type than expected', () => {
		const setup = () => {
			const wall = { ...wallWithSections, title: null, description: 5 };
			const data = buildData(wall, [
				buildSection({ title: 'with index', sort_index: 10 }),
				buildSection({ title: null, sort_index: '5' }),
				{ type: 'wall_section' },
			]);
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
			const data = buildData({ ...wallWithSections, viz: 'timeline_v2' }, [buildSection({ id: 1, title: 'first' })]);
			const reason = BoardImportJobLogReason.SOURCE_BOARD_TYPE_NOT_SUPPORTED;

			return { data, reason };
		};

		it('should reject the job', () => {
			const { data, reason } = setup();

			let error: unknown;
			try {
				mapPadletBoard(data, source);
			} catch (thrownError: unknown) {
				error = thrownError;
			}

			expect(error).toBeInstanceOf(BoardImportJobRejectedError);
			expect(error).toHaveProperty('reason', reason);
		});
	});
});

describe('checkPadletView', () => {
	it.each(['grid', 'shelf'])('should not throw for the view %s', (viz) => {
		const act = (): void => checkPadletView({ viz });

		expect(act).not.toThrow();
	});

	it.each([
		{ name: 'another view', wall: { viz: 'map' } },
		{ name: 'no view', wall: {} },
	])('should throw for a Padlet with $name', ({ wall }) => {
		const act = (): void => checkPadletView(wall);

		expect(act).toThrow(BoardImportJobRejectedError);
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
