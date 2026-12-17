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

	// The reader does not read the sections of a Padlet that does not show them, so such a board can have no fixture.
	const readData = (board: string, hasSectionsFixture = true): PadletBoardData => {
		const { wall } = readJson(`starting-state-${board}.json`);
		const data: PadletBoardData = {
			wall: isJsonObject(wall) ? wall : {},
			sections: hasSectionsFixture ? toJsonObjects(readJson(`sections-${board}.json`).data) : [],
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

	const wallOfMap = { ...wallWithoutSections, viz: 'map' };
	const place = { latitude: 48.0676439, longitude: 11.5469239 };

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
			const data = readData('grid', false);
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

	describe('when the Padlet does not show sections but has sections', () => {
		const setup = () => {
			const post = buildPost({ subject: 'Post' });
			const data = buildData(wallWithoutSections, [buildSection({ id: 1, title: 'Section 1' })], [post]);
			const expectedSections = [{ title: '', cards: [buildCard('Post')] }];

			return { data, expectedSections };
		};

		it('should map one section without a title', () => {
			const { data, expectedSections } = setup();

			const result = mapPadletBoard(data, source, isFileOfSource);

			expect(result.sections).toEqual(expectedSections);
		});
	});

	describe('when the Padlet is a map', () => {
		const setup = () => {
			const data = readData('map', false);
			const expectedSections = [
				{
					title: '',
					cards: [
						{
							...buildCard('FWU Institut für Film und Bild gGmbH, Bavariafilmplatz, Grünwald, Germany'),
							coordinates: { latitude: 48.0676439, longitude: 11.5469239 },
							elements: [{ type: IntermediateElementType.TEXT, html: '<p>FWU IfFuB</p>' }],
						},
						{
							...buildCard('MaibornWolff Spain SL (Valencia), Carrer del Comte de Montornés, València'),
							coordinates: { latitude: 39.4739832, longitude: -0.3722242 },
							elements: [{ type: IntermediateElementType.TEXT, html: '<p>Spain</p>' }],
						},
						{
							...buildCard('Augsburg, Germany'),
							coordinates: { latitude: 48.3705449, longitude: 10.89779 },
							elements: [
								{ type: IntermediateElementType.TEXT, html: '<p>Skyline</p>' },
								expect.objectContaining({ type: IntermediateElementType.FILE, name: 'Augsburg_skyline.jpg' }),
							],
						},
					],
				},
			];

			return { data, expectedSections };
		};

		it('should map the place of each post to the coordinates of its card, in the order of the posts', () => {
			const { data, expectedSections } = setup();

			const result = mapPadletBoard(data, source, isFileOfSource);

			expect(result.sections).toEqual(expectedSections);
		});
	});

	describe('when the Padlet is not a map', () => {
		const setup = () => {
			const locationName = 'Augsburg, Germany';
			const post = buildPost({ subject: 'Class trip', location_point: place, location_name: locationName });
			const data = buildData(wallWithoutSections, [], [post]);
			const dataOfMap = buildData(wallOfMap, [], [post]);
			const expectedCardOfMap = {
				...buildCard('Class trip'),
				coordinates: place,
				elements: [{ type: IntermediateElementType.LOCATION, name: locationName }],
			};

			return { data, dataOfMap, expectedCardOfMap };
		};

		it('should map no coordinates and no place name, which the same post on a map has', () => {
			const { data, dataOfMap, expectedCardOfMap } = setup();

			const result = mapPadletBoard(data, source, isFileOfSource);
			const resultOfMap = mapPadletBoard(dataOfMap, source, isFileOfSource);

			expect(result.sections[0].cards[0]).toEqual(buildCard('Class trip'));
			expect(resultOfMap.sections[0].cards[0]).toEqual(expectedCardOfMap);
		});
	});

	describe('when the Padlet is a canvas', () => {
		const setup = () => {
			const wallOfCanvas = { ...wallWithoutSections, viz: 'free' };
			const posts = [
				buildPost({ subject: 'With a place', top: 120, left: -40, sort_index: 3 }),
				buildPost({ subject: 'With a place in an object', position: { top: 10, left: 20 }, sort_index: 2 }),
				buildPost({
					subject: 'Without a place',
					top: null,
					left: null,
					position: { top: null, left: null },
					sort_index: 1,
				}),
			];
			const data = buildData(wallOfCanvas, [], posts);
			const dataOfWall = buildData(wallWithoutSections, [], posts);
			const expectedPositions = [
				{ top: 120, left: -40 },
				{ top: 10, left: 20 },
				{ top: 0, left: 0 },
			];

			return { data, dataOfWall, expectedPositions };
		};

		it('should give each card a free position', () => {
			const { data, expectedPositions } = setup();

			const result = mapPadletBoard(data, source, isFileOfSource);

			expect(result.sections[0].cards.map((card) => card.position)).toEqual(expectedPositions);
		});

		it('should give no position to the same posts in another view', () => {
			const { dataOfWall } = setup();

			const result = mapPadletBoard(dataOfWall, source, isFileOfSource);

			expect(result.sections[0].cards.map((card) => card.position)).toEqual([undefined, undefined, undefined]);
		});
	});

	describe('when a map groups its posts by section', () => {
		const setup = () => {
			const data = buildData(
				{ ...wallWithSections, viz: 'map' },
				[buildSection({ id: 2, title: 'section', sort_index: 1 })],
				[buildPost({ subject: 'post', wall_section_id: 2, location_point: place })]
			);

			return { data, place };
		};

		it('should map the coordinates of a card in a section', () => {
			const { data, place } = setup();

			const result = mapPadletBoard(data, source, isFileOfSource);

			expect(result.sections[0].cards[0].coordinates).toEqual(place);
		});
	});

	describe('when a post of a map has no valid place', () => {
		const setup = (locationPoint: unknown) => {
			const data = buildData(
				wallOfMap,
				[],
				[
					buildPost({ subject: 'invalid', location_point: locationPoint, sort_index: 2 }),
					buildPost({ subject: 'valid', location_point: place, sort_index: 1 }),
				]
			);

			return { data, place };
		};

		it.each([
			{ name: 'is missing', locationPoint: undefined },
			{ name: 'is empty', locationPoint: {} },
			{ name: 'is null', locationPoint: null },
			{ name: 'has no longitude', locationPoint: { latitude: 48 } },
			{ name: 'has texts as values', locationPoint: { latitude: '48', longitude: '11' } },
			{ name: 'has a value that is not a number', locationPoint: { latitude: Number.NaN, longitude: 11 } },
		])('should map no coordinates when the place $name', ({ locationPoint }) => {
			const { data, place } = setup(locationPoint);

			const result = mapPadletBoard(data, source, isFileOfSource);

			expect(titlesOfCards(result.sections[0].cards)).toEqual(['invalid', 'valid']);
			expect(result.sections[0].cards[0].coordinates).toBeUndefined();
			expect(result.sections[0].cards[1].coordinates).toEqual(place);
		});
	});

	describe('when a post of a map has another title than the name of its place', () => {
		const setup = () => {
			const locationName = 'Augsburg, Germany';
			const data = buildData(
				wallOfMap,
				[],
				[buildPost({ subject: 'Class trip', body: '<p>text</p>', location_name: ` ${locationName} ` })]
			);
			const expectedElements = [
				{ type: IntermediateElementType.LOCATION, name: locationName },
				{ type: IntermediateElementType.TEXT, html: '<p>text</p>' },
			];

			return { data, expectedElements };
		};

		it('should map the name of the place as the first element', () => {
			const { data, expectedElements } = setup();

			const result = mapPadletBoard(data, source, isFileOfSource);

			expect(result.sections[0].cards[0].elements).toEqual(expectedElements);
		});
	});

	describe('when a post of a map has no name of a place other than its title', () => {
		const setup = (locationName: unknown) => {
			const data = buildData(wallOfMap, [], [buildPost({ subject: 'Augsburg', location_name: locationName })]);

			return { data };
		};

		it.each([
			{ name: 'is the title', locationName: ' Augsburg ' },
			{ name: 'is empty', locationName: ' ' },
			{ name: 'is missing', locationName: undefined },
		])('should map no element when the name $name', ({ locationName }) => {
			const { data } = setup(locationName);

			const result = mapPadletBoard(data, source, isFileOfSource);

			expect(result.sections[0].cards[0].elements).toEqual([]);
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
