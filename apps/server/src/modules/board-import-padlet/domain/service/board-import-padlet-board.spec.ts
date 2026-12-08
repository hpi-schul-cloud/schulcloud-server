import { type BoardImportSource, type IntermediateCard, IntermediateElementType } from '@modules/board-import';
import { BOARD_IMPORT_PADLET_SOURCE_TYPE } from '../../board-import-padlet.constants';
import { readPadletFixture } from '../../testing';
import {
	hasPadletSections,
	mapPadletBoard,
	PADLET_NOT_SUPPORTED_KIND_CUSTOM_FIELD,
	type PadletBoardData,
} from './board-import-padlet-board';
import { isJsonObject, type JsonObject, toJsonObjects } from './padlet-json';

describe('mapPadletBoard', () => {
	const isFileOfSource = (): boolean => true;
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

	const buildSection = (attributes: JsonObject): JsonObject => {
		return { type: 'wall_section', attributes };
	};

	const buildPost = (attributes: JsonObject): JsonObject => {
		return { type: 'wish', attributes };
	};

	const buildData = (wall: JsonObject, sections: JsonObject[] = [], posts: JsonObject[] = []): PadletBoardData => {
		return { wall, sections, posts };
	};

	const wallWithoutSections = { title: 'Board', description: '', viz: 'grid' };
	const wallWithSections = {
		...wallWithoutSections,
		viz: 'shelf',
		wish_arrangement: { group_by: 'section', default_section_id: 2 },
	};

	const buildCard = (title: string): IntermediateCard => {
		return { title, elements: [] };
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
				sections: [
					{
						title: 'Bilders',
						cards: [
							{ ...buildCard('Falleros'), elements: [expect.objectContaining({ type: IntermediateElementType.FILE })] },
							{ ...buildCard('Mjamjam'), elements: [expect.objectContaining({ type: IntermediateElementType.FILE })] },
						],
					},
					{
						title: 'Keine Bilders',
						cards: [{ ...buildCard('FWU'), elements: [{ type: IntermediateElementType.LOCATION, name: 'fwu' }] }],
					},
					{ title: 'Leer', cards: [] },
				],
			};

			return { data, expectedBoard };
		};

		it('should map one section for each section of the Padlet, with one card for each post', () => {
			const { data, expectedBoard } = setup();

			const result = mapPadletBoard(data, source, isFileOfSource);

			expect(result).toEqual(expectedBoard);
		});

		it('should copy the source', () => {
			const { data } = setup();

			const result = mapPadletBoard(data, source, isFileOfSource);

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
							...buildCard('Oopsie'),
							elements: [
								{ type: IntermediateElementType.TEXT, html: '<p>Oh no!</p>' },
								expect.objectContaining({ type: IntermediateElementType.FILE, name: 'img1.jpg' }),
							],
						},
						{ ...buildCard('FWU'), elements: [{ type: IntermediateElementType.LINK, url: 'https://fwu.de' }] },
						{ ...buildCard('Bum'), elements: [expect.objectContaining({ type: IntermediateElementType.FILE })] },
						{ ...buildCard('Grünwald'), elements: [{ type: IntermediateElementType.LOCATION, name: 'fwu' }] },
						{
							...buildCard('Red post'),
							color: 'red',
							colorFilled: true,
							elements: [
								{ type: IntermediateElementType.TEXT, html: '<p>This is just some basic text with beer 🍻</p>' },
								{ type: IntermediateElementType.NOT_SUPPORTED, kind: PADLET_NOT_SUPPORTED_KIND_CUSTOM_FIELD },
							],
						},
					],
				},
			];

			return { data, expectedSections };
		};

		it('should map one section without a title that has the cards of all posts', () => {
			const { data, expectedSections } = setup();

			const result = mapPadletBoard(data, source, isFileOfSource);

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

			const result = mapPadletBoard(data, source, isFileOfSource);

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

			const result = mapPadletBoard(data, source, isFileOfSource);

			expect(result.sections.map((section) => section.title)).toEqual(titles);
		});

		it('should sort the posts by the falling sort index, also when it is negative', () => {
			const { data, titles } = setup();

			const result = mapPadletBoard(data, source, isFileOfSource);

			expect(titlesOfCards(result.sections[0].cards)).toEqual(titles);
		});
	});

	describe('when posts are pinned', () => {
		const setup = () => {
			const data = buildData(
				wallWithoutSections,
				[],
				[
					buildPost({ subject: 'not pinned', sort_index: 30, pinned_at: null }),
					buildPost({ subject: 'second pinned', sort_index: 10, pinned_at: '2026-12-01T10:00:00Z' }),
					buildPost({ subject: 'first pinned', sort_index: 20, pinned_at: '2026-12-02T10:00:00Z' }),
				]
			);
			const titles = ['first pinned', 'second pinned', 'not pinned'];

			return { data, titles };
		};

		it('should put the pinned posts first, each group by the falling sort index', () => {
			const { data, titles } = setup();

			const result = mapPadletBoard(data, source, isFileOfSource);

			expect(titlesOfCards(result.sections[0].cards)).toEqual(titles);
		});
	});

	describe('when a post has a text, an attachment and custom fields', () => {
		const setup = () => {
			const url = 'https://page.example/';
			const html = '<p>Text</p>';
			const post = buildPost({ subject: 'post', body: html, attachment: url, custom_properties: { field: 'value' } });
			const data = buildData(wallWithoutSections, [], [post]);
			const expectedElements = [
				{ type: IntermediateElementType.TEXT, html },
				{ type: IntermediateElementType.LINK, url },
				{ type: IntermediateElementType.NOT_SUPPORTED, kind: PADLET_NOT_SUPPORTED_KIND_CUSTOM_FIELD },
			];

			return { data, expectedElements };
		};

		it('should map the text first, then the attachment', () => {
			const { data, expectedElements } = setup();

			const result = mapPadletBoard(data, source, isFileOfSource);

			expect(result.sections[0].cards[0].elements).toEqual(expectedElements);
		});
	});

	describe('when a post has empty custom fields', () => {
		const setup = () => {
			const data = buildData(wallWithoutSections, [], [buildPost({ subject: 'post', custom_properties: {} })]);
			const expectedCard: IntermediateCard = { title: 'post', elements: [] };

			return { data, expectedCard };
		};

		it('should map no element for the custom fields', () => {
			const { data, expectedCard } = setup();

			const result = mapPadletBoard(data, source, isFileOfSource);

			expect(result.sections[0].cards).toEqual([expectedCard]);
		});
	});

	describe('when a section has a colour', () => {
		const setup = () => {
			const color = 'purple';
			const data = buildData(wallWithSections, [
				buildSection({ id: 1, title: 'with colour', color, sort_index: 1 }),
				buildSection({ id: 2, title: 'without colour', color: null, sort_index: 2 }),
			]);
			const colors = [color, undefined];

			return { data, colors };
		};

		it('should map the colour, and no colour for a section without one', () => {
			const { data, colors } = setup();

			const result = mapPadletBoard(data, source, isFileOfSource);

			expect(result.sections.map((section) => section.color)).toEqual(colors);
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
			const titlesBySection = [titlesOfFirst, titlesWithoutSection];
			const titlesBySectionWithoutDefault = [[...titlesOfFirst, ...titlesWithoutSection], []];

			return { data, dataWithoutDefaultSection, titlesBySection, titlesBySectionWithoutDefault };
		};

		it('should put the card into the default section of the Padlet', () => {
			const { data, titlesBySection } = setup();

			const result = mapPadletBoard(data, source, isFileOfSource);

			expect(result.sections.map((section) => titlesOfCards(section.cards))).toEqual(titlesBySection);
		});

		it('should put the card into the first section when the Padlet names no default section', () => {
			const { dataWithoutDefaultSection, titlesBySectionWithoutDefault } = setup();

			const result = mapPadletBoard(dataWithoutDefaultSection, source, isFileOfSource);

			expect(result.sections.map((section) => titlesOfCards(section.cards))).toEqual(titlesBySectionWithoutDefault);
		});
	});

	describe('when the Padlet shows sections but the data have none', () => {
		const setup = () => {
			const data = buildData(wallWithSections, [], [buildPost({ subject: 'post', wall_section_id: 1 })]);
			const sectionTitles = [''];
			const titles = ['post'];

			return { data, sectionTitles, titles };
		};

		it('should map one section without a title that has the cards of all posts', () => {
			const { data, sectionTitles, titles } = setup();

			const result = mapPadletBoard(data, source, isFileOfSource);

			expect(result.sections.map((section) => section.title)).toEqual(sectionTitles);
			expect(titlesOfCards(result.sections[0].cards)).toEqual(titles);
		});
	});

	describe('when a post has a colour and Padlet hides its content', () => {
		const setup = () => {
			const title = 'hidden';
			const color = 'red';
			const data = buildData(wallWithoutSections, [], [buildPost({ subject: title, color, is_content_hidden: true })]);
			const expectedCard: IntermediateCard = { title, color, colorFilled: true, contentHidden: true, elements: [] };

			return { data, expectedCard };
		};

		it('should map a filled colour and the hidden content', () => {
			const { data, expectedCard } = setup();

			const result = mapPadletBoard(data, source, isFileOfSource);

			expect(result.sections[0].cards).toEqual([expectedCard]);
		});
	});

	describe('when a post has no title, no text and no colour', () => {
		const setup = () => {
			const data = buildData(wallWithoutSections, [], [buildPost({ subject: null, body: ' \n', color: null })]);
			const expectedCard: IntermediateCard = { title: '', elements: [] };

			return { data, expectedCard };
		};

		it('should map a card without a title and without elements', () => {
			const { data, expectedCard } = setup();

			const result = mapPadletBoard(data, source, isFileOfSource);

			expect(result.sections[0].cards).toEqual([expectedCard]);
		});
	});

	describe('when the Padlet has no background and a font', () => {
		const setup = () => {
			const data = buildData({ ...wallWithoutSections, background: null, font_id: 1 });

			return { data };
		};

		it('should map no background and no font', () => {
			const { data } = setup();

			const result = mapPadletBoard(data, source, isFileOfSource);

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

			const result = mapPadletBoard(data, source, isFileOfSource);

			expect(result.title).toEqual(emptyText);
			expect(result.description).toEqual(emptyText);
			expect(result.sections.map((section) => section.title)).toEqual(titles);
		});
	});

	describe('when the Padlet has a view that is not the wall and not the columns', () => {
		const setup = () => {
			const data = buildData(
				{ ...wallWithSections, viz: 'timeline_v2' },
				[
					buildSection({ id: 1, title: 'first', sort_index: 1 }),
					buildSection({ id: 2, title: 'second', sort_index: 2 }),
				],
				[buildPost({ subject: 'post', wall_section_id: 1 })]
			);
			const sectionTitles = ['first', 'second'];
			const cardTitles = ['post'];

			return { data, sectionTitles, cardTitles };
		};

		it('should map the sections and posts in the same way', () => {
			const { data, sectionTitles, cardTitles } = setup();

			const result = mapPadletBoard(data, source, isFileOfSource);

			expect(result.sections.map((section) => section.title)).toEqual(sectionTitles);
			expect(titlesOfCards(result.sections[0].cards)).toEqual(cardTitles);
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
