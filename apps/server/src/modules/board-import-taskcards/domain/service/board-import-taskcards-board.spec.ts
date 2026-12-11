import {
	BoardImportJobLogReason,
	BoardImportJobRejectedError,
	type BoardImportSource,
	type IntermediateConnection,
	type IntermediateElement,
	IntermediateElementType,
	type IntermediateSection,
} from '@modules/board-import';
import { BOARD_IMPORT_TASKCARDS_SOURCE_TYPE } from '../../board-import-taskcards.constants';
import { readTaskcardsFixture } from '../../testing';
import {
	mapTaskcardsBoard,
	TASKCARDS_NOT_SUPPORTED_KIND_CONTACT,
	TASKCARDS_SECTION_TITLE_FOR_CARDS_WITHOUT_LIST,
} from './board-import-taskcards-board';
import { isJsonObject, type JsonObject } from './taskcards-json';

describe('mapTaskcardsBoard', () => {
	const source: BoardImportSource = {
		type: BOARD_IMPORT_TASKCARDS_SOURCE_TYPE,
		link: 'https://www.taskcards.de/#/board/793bed21-a8ac-4a26-910e-2c3305ac6c0d',
	};

	const file = (name: string, mimeType: string, sizeInBytes: number, id: string): IntermediateElement => {
		const url = `https://taskcards.s3.hidrive.strato.com/attachments/${id}`;

		return { type: IntermediateElementType.FILE, name, url, mimeType, sizeInBytes };
	};

	const text = (html: string): IntermediateElement => {
		return { type: IntermediateElementType.TEXT, html };
	};

	const readBoardFixture = (name = 'board-pinboard.json'): JsonObject => {
		const answer: unknown = JSON.parse(readTaskcardsFixture(name));
		const data = isJsonObject(answer) ? answer.data : undefined;
		const board = isJsonObject(data) ? data.board : undefined;
		if (!isJsonObject(board)) {
			throw new Error('The fixture contains no board');
		}

		return board;
	};

	const findDescription = (board: JsonObject, title: string): string => {
		const cards: unknown[] = Array.isArray(board.cards) ? board.cards : [];
		const description = cards.filter(isJsonObject).find((item) => item.title === title)?.description;
		if (typeof description !== 'string') {
			throw new Error('The fixture contains no card with this title');
		}

		return description;
	};

	describe('when the board is the pinboard of the test boards', () => {
		const setup = () => {
			const board = readBoardFixture();
			const richTextHtml = findDescription(board, 'Rich text');
			const expectedSections = [
				{
					title: 'Green',
					color: '#3cdd3c',
					cards: [
						{
							title: '',
							color: '#93ec93',
							elements: [file('img1.jpg', 'image/jpeg', 133462, '6ea14b97-3630-49ed-a923-3c70e36ea2c8')],
						},
					],
				},
				{
					title: 'Yellow',
					color: '#dddd3c',
					cards: [
						{
							title: 'FWU',
							color: '#ecec93',
							elements: [{ type: IntermediateElementType.LINK, url: 'https://fwu.de' }],
						},
						{ title: 'Rich text', color: '#ecec93', elements: [text(richTextHtml)] },
					],
				},
				{
					title: 'Red',
					color: '#981b1b',
					cards: [
						{ title: 'Foobar', color: undefined, elements: [] },
						{
							title: 'Collapsed ugly card',
							color: '#dd3c3c',
							collapsed: true,
							elements: [
								text('Picture + colors changed'),
								file('img1.jpg', 'image/jpeg', 133462, '1b0bf8d0-3cad-4957-b031-dcf8d7d01594'),
							],
						},
					],
				},
				{
					title: 'No color',
					color: undefined,
					cards: [
						{
							title: 'Video call',
							color: undefined,
							elements: [{ type: IntermediateElementType.VIDEO_CONFERENCE }],
						},
						{
							title: 'PDF',
							color: undefined,
							elements: [file('FWU Katalog.pdf', 'application/pdf', 10288802, 'b49a53ac-2a25-46b7-8925-19c365f3dff8')],
						},
					],
				},
			];

			return { board, expectedSections };
		};

		it('should return the version, the source, the title and the description of the board', () => {
			const { board } = setup();

			const result = mapTaskcardsBoard(board, source);

			expect(result).toEqual(
				expect.objectContaining({
					version: 1,
					source,
					title: board.name,
					description: board.description,
				})
			);
		});

		it('should return one section for each list and one card for each card, in the order of the positions', () => {
			const { board, expectedSections } = setup();

			const result = mapTaskcardsBoard(board, source);

			expect(result.sections).toEqual(expectedSections);
		});
	});

	describe('when a card has all kinds of content', () => {
		const setup = () => {
			const description = '<b>Text</b>';
			const link = 'https://example.com';
			const board = {
				type: 0,
				lists: [{ id: 'list', name: 'List', position: 0 }],
				cards: [
					{
						title: 'Card',
						description,
						link,
						videoConference: 'Moderator',
						enableContract: true,
						attachments: [
							{ filename: 'a.pdf', length: 'unknown' },
							{ filename: 'b.pdf', downloadLink: '' },
						],
						kanbanPosition: { listId: 'list', position: 0 },
					},
				],
			};
			const expectedElements = [
				{ type: IntermediateElementType.VIDEO_CONFERENCE },
				text(description),
				{ type: IntermediateElementType.LINK, url: link },
				{
					type: IntermediateElementType.FILE,
					name: 'a.pdf',
					url: undefined,
					mimeType: undefined,
					sizeInBytes: undefined,
				},
				{
					type: IntermediateElementType.FILE,
					name: 'b.pdf',
					url: undefined,
					mimeType: undefined,
					sizeInBytes: undefined,
				},
				{ type: IntermediateElementType.NOT_SUPPORTED, kind: TASKCARDS_NOT_SUPPORTED_KIND_CONTACT },
			];

			return { board, expectedElements };
		};

		it('should return one element for each content, in a fixed order, and the contact function as not supported', () => {
			const { board, expectedElements } = setup();

			const result = mapTaskcardsBoard(board, source);

			expect(result.sections[0].cards[0].elements).toEqual(expectedElements);
		});
	});

	describe('when the link of a card has spaces around it', () => {
		const setup = () => {
			const url = 'https://example.com';
			const board = {
				type: 0,
				lists: [{ id: 'list', name: 'List', position: 0 }],
				cards: [{ title: 'Card', link: `  ${url}  `, kanbanPosition: { listId: 'list', position: 0 } }],
			};
			const expectedElements = [{ type: IntermediateElementType.LINK, url }];

			return { board, expectedElements };
		};

		it('should return the link without the spaces', () => {
			const { board, expectedElements } = setup();

			const result = mapTaskcardsBoard(board, source);

			expect(result.sections[0].cards[0].elements).toEqual(expectedElements);
		});
	});

	describe('when the board has content that the target board does not permit', () => {
		const setup = () => {
			const longTitle = 'a'.repeat(300);
			const board = {
				type: 0,
				name: longTitle,
				lists: [
					{ id: 'empty-list', name: '', position: 0 },
					{ id: 'list', name: longTitle, position: 1 },
				],
				cards: [{ title: '', description: '  ', link: '', kanbanPosition: { listId: 'list', position: 0 } }],
			};
			const expectedSections = [
				{ title: '', color: undefined, cards: [] },
				{ title: longTitle, color: undefined, cards: [{ title: '', color: undefined, elements: [] }] },
			];

			return { board, longTitle, expectedSections };
		};

		it('should keep long titles, empty sections and empty cards', () => {
			const { board, longTitle, expectedSections } = setup();

			const result = mapTaskcardsBoard(board, source);

			expect(result.title).toBe(longTitle);
			expect(result.sections).toEqual(expectedSections);
		});
	});

	describe('when cards have no list or a list that does not exist', () => {
		const setup = () => {
			const board = {
				type: 0,
				lists: [{ id: 'list', name: 'List', position: 0 }],
				cards: [
					{ title: 'Unknown list', kanbanPosition: { listId: 'other', position: 1 } },
					{ title: 'No position', kanbanPosition: null },
					{ title: 'In list', kanbanPosition: { listId: 'list', position: 0 } },
				],
			};
			const expectedSections = [
				{ title: 'List', color: undefined, cards: [{ title: 'In list', color: undefined, elements: [] }] },
				{
					title: TASKCARDS_SECTION_TITLE_FOR_CARDS_WITHOUT_LIST,
					cards: [
						{ title: 'No position', color: undefined, elements: [] },
						{ title: 'Unknown list', color: undefined, elements: [] },
					],
				},
			];

			return { board, expectedSections };
		};

		it('should put these cards into an additional last section', () => {
			const { board, expectedSections } = setup();

			const result = mapTaskcardsBoard(board, source);

			expect(result.sections).toEqual(expectedSections);
		});
	});

	describe('when lists or cards have the same position', () => {
		const setup = () => {
			const board = {
				type: 0,
				lists: [
					{ id: 'first', name: 'First', position: 0 },
					{ id: 'second', name: 'Second', position: 0 },
				],
				cards: [
					{ title: 'Card 1', kanbanPosition: { listId: 'first', position: 0 } },
					{ title: 'Card 2', kanbanPosition: { listId: 'first', position: 0 } },
				],
			};
			const expectedSectionTitles = ['First', 'Second'];
			const expectedCardTitles = ['Card 1', 'Card 2'];

			return { board, expectedSectionTitles, expectedCardTitles };
		};

		it('should keep the order of the answer', () => {
			const { board, expectedSectionTitles, expectedCardTitles } = setup();

			const result = mapTaskcardsBoard(board, source);

			expect(result.sections.map((section) => section.title)).toEqual(expectedSectionTitles);
			expect(result.sections[0].cards.map((card) => card.title)).toEqual(expectedCardTitles);
		});
	});

	describe('when a list or a card is white', () => {
		const setup = () => {
			const board = {
				type: 0,
				lists: [{ id: 'list', name: 'List', position: 0, color: '#FFFFFF' }],
				cards: [{ title: 'Card', color: '#ffffff', kanbanPosition: { listId: 'list', position: 0 } }],
			};
			const expectedSections = [
				{ title: 'List', color: undefined, cards: [{ title: 'Card', color: undefined, elements: [] }] },
			];

			return { board, expectedSections };
		};

		it('should map white to no colour', () => {
			const { board, expectedSections } = setup();

			const result = mapTaskcardsBoard(board, source);

			expect(result.sections).toEqual(expectedSections);
		});
	});

	describe('when cards have comments and reactions', () => {
		const setup = () => {
			const kanbanPosition = { listId: 'list', position: 0 };
			const board = {
				type: 0,
				lists: [{ id: 'list', name: 'List', position: 0 }],
				cards: [
					{
						title: 'Comments',
						comments: [{ id: 'comment-1' }, { id: 'comment-2' }],
						reaction_count: 0,
						kanbanPosition,
					},
					{ title: 'Reactions', comments: [], reaction_count: 3, kanbanPosition },
					{ title: 'Reactions as text', reaction_count: '2', kanbanPosition },
					{ title: 'Nothing', comments: null, reaction_count: null, kanbanPosition },
					{ title: 'Values of a wrong type', comments: 'comment', reaction_count: 'many', kanbanPosition },
				],
			};
			const expectedCards = [
				{ title: 'Comments', hasCommentsOrReactions: true, elements: [] },
				{ title: 'Reactions', hasCommentsOrReactions: true, elements: [] },
				{ title: 'Reactions as text', hasCommentsOrReactions: true, elements: [] },
				{ title: 'Nothing', elements: [] },
				{ title: 'Values of a wrong type', elements: [] },
			];

			return { board, expectedCards };
		};

		it('should mark only the cards that have them', () => {
			const { board, expectedCards } = setup();

			const result = mapTaskcardsBoard(board, source);

			expect(result.sections[0].cards).toEqual(expectedCards);
		});
	});

	describe('when the board has values of a wrong type', () => {
		const setup = () => {
			const board = {
				type: 0,
				name: 1,
				description: null,
				lists: [null, 'list', { id: 'list', name: 2, position: '1', color: 3 }],
				cards: [
					'card',
					{ title: null, description: 4, link: 5, attachments: 'none', kanbanPosition: { listId: 'list' } },
				],
			};
			const expectedBoard = {
				version: 1,
				source,
				title: '',
				description: '',
				sections: [{ title: '', color: undefined, cards: [{ title: '', color: undefined, elements: [] }] }],
			};

			return { board, expectedBoard };
		};

		it('should use empty values and skip entries that are not objects', () => {
			const { board, expectedBoard } = setup();

			const result = mapTaskcardsBoard(board, source);

			expect(result).toEqual(expectedBoard);
		});
	});

	describe('when lists have no id or the same id', () => {
		const setup = () => {
			const board = {
				type: 0,
				lists: [
					{ name: 'No id', position: 0 },
					{ id: 'list', name: 'First', position: 1 },
					{ id: 'list', name: 'Second', position: 2 },
				],
				cards: [
					{ title: 'No position', kanbanPosition: null },
					{ title: 'In list', kanbanPosition: { listId: 'list', position: 0 } },
				],
			};
			const expectedSections = [
				{ title: 'No id', color: undefined, cards: [] },
				{ title: 'First', color: undefined, cards: [{ title: 'In list', color: undefined, elements: [] }] },
				{ title: 'Second', color: undefined, cards: [] },
				{
					title: TASKCARDS_SECTION_TITLE_FOR_CARDS_WITHOUT_LIST,
					cards: [{ title: 'No position', color: undefined, elements: [] }],
				},
			];

			return { board, expectedSections };
		};

		it('should put each card into only one section', () => {
			const { board, expectedSections } = setup();

			const result = mapTaskcardsBoard(board, source);

			expect(result.sections).toEqual(expectedSections);
		});
	});

	describe('when an attachment has a size that is not a whole number of bytes', () => {
		const setup = () => {
			const lengths = [' ', '-1', '1.5', '0x10', '1e3'];
			const board = {
				type: 0,
				lists: [{ id: 'list', name: 'List', position: 0 }],
				cards: [
					{
						title: 'Card',
						attachments: lengths.map((length) => {
							return { filename: 'a.pdf', length };
						}),
						kanbanPosition: { listId: 'list', position: 0 },
					},
				],
			};
			const expectedElements = lengths.map(() => {
				return {
					type: IntermediateElementType.FILE,
					name: 'a.pdf',
					url: undefined,
					mimeType: undefined,
					sizeInBytes: undefined,
				};
			});

			return { board, expectedElements };
		};

		it('should return the files without a size', () => {
			const { board, expectedElements } = setup();

			const result = mapTaskcardsBoard(board, source);

			expect(result.sections[0].cards[0].elements).toEqual(expectedElements);
		});
	});

	describe('when the board has no lists and no cards', () => {
		const setup = () => {
			const board = { type: 0 };
			const expectedSections: IntermediateSection[] = [];

			return { board, expectedSections };
		};

		it('should return a board without sections', () => {
			const { board, expectedSections } = setup();

			const result = mapTaskcardsBoard(board, source);

			expect(result.sections).toEqual(expectedSections);
		});
	});

	describe('when the board is the world map of the test boards', () => {
		const setup = () => {
			const board = readBoardFixture('board-world-map.json');
			const expectedSections: IntermediateSection[] = [
				{
					title: 'Test map',
					cards: [
						{
							title: 'Valencia',
							color: '#dd8c3c',
							coordinates: { latitude: 39.4922, longitude: -0.374313 },
							elements: [text('Is a bit warm in summer')],
						},
						{
							title: 'Paris',
							color: undefined,
							coordinates: { latitude: 48.9541, longitude: 2.25985 },
							elements: [text('Has a rusty tower')],
						},
						{
							title: 'Bamberg',
							color: undefined,
							coordinates: { latitude: 49.9011, longitude: 10.8839 },
							elements: [
								text('🍻🍻🍻🍻🍻🍻'),
								{ type: IntermediateElementType.LINK, url: 'https://www.schlenkerla.de/' },
							],
						},
						{
							title: 'München',
							color: undefined,
							coordinates: { latitude: 48.1423, longitude: 11.5478 },
							elements: [text('MW/FWU')],
						},
					],
				},
			];

			return { board, expectedSections };
		};

		it('should return one section with the title of the board and the cards from west to east', () => {
			const { board, expectedSections } = setup();

			const result = mapTaskcardsBoard(board, source);

			expect(result.sections).toEqual(expectedSections);
		});

		it('should return the title and the description of the board', () => {
			const { board } = setup();

			const result = mapTaskcardsBoard(board, source);

			expect(result).toEqual(
				expect.objectContaining({
					version: 1,
					source,
					title: board.name,
					description: board.description,
				})
			);
		});
	});

	describe('when cards of a world map have no coordinates or the same longitude', () => {
		const setup = () => {
			const position = (lat: unknown, lng: unknown): JsonObject => {
				return { lat, lng };
			};
			const board = {
				type: 3,
				name: 'Map',
				lists: [{ id: 'list', name: 'List', position: 0 }],
				cards: [
					{ title: 'No position', worldMapPosition: null },
					{ title: 'East', worldMapPosition: position(1, 20), kanbanPosition: { listId: 'list', position: 0 } },
					{ title: 'On a repeated world', worldMapPosition: position(1, 370.5) },
					{ title: 'Middle 1', worldMapPosition: position(50, 0) },
					{ title: 'Latitude of a wrong type', worldMapPosition: position('1', 2) },
					{ title: 'Middle 2', worldMapPosition: position(-50, 0) },
					{ title: 'Longitude that is not finite', worldMapPosition: position(1, Number.POSITIVE_INFINITY) },
					{ title: 'West', worldMapPosition: position(1, -170) },
					{ title: 'Latitude outside of the world', worldMapPosition: position(-95, 10) },
					{ title: 'Position of a wrong type', worldMapPosition: '1,2' },
				],
			};
			const expectedTitles = [
				'West',
				'Middle 1',
				'Middle 2',
				'On a repeated world',
				'East',
				'No position',
				'Latitude of a wrong type',
				'Longitude that is not finite',
				'Latitude outside of the world',
				'Position of a wrong type',
			];
			const expectedLongitudes = [-170, 0, 0, 10.5, 20];

			return { board, expectedTitles, expectedLongitudes };
		};

		it('should put the cards without coordinates last and keep the order of the answer for the others', () => {
			const { board, expectedTitles } = setup();

			const result = mapTaskcardsBoard(board, source);

			expect(result.sections).toHaveLength(1);
			expect(result.sections[0].cards.map((card) => card.title)).toEqual(expectedTitles);
		});

		it('should give coordinates only to the cards that have them, with a longitude on one world', () => {
			const { board, expectedLongitudes } = setup();

			const result = mapTaskcardsBoard(board, source);

			const longitudes = result.sections[0].cards.flatMap((card) => card.coordinates?.longitude ?? []);
			expect(longitudes).toEqual(expectedLongitudes);
		});
	});

	describe('when a world map has no title and no cards', () => {
		const setup = () => {
			const board = { type: 3 };
			const expectedSections: IntermediateSection[] = [{ title: '', cards: [] }];

			return { board, expectedSections };
		};

		it('should return one empty section with an empty title', () => {
			const { board, expectedSections } = setup();

			const result = mapTaskcardsBoard(board, source);

			expect(result.sections).toEqual(expectedSections);
		});
	});

	describe('when a card of a pinboard has a position on the world map', () => {
		const setup = () => {
			const board = {
				type: 0,
				lists: [{ id: 'list', name: 'List', position: 0 }],
				cards: [
					{
						title: 'Card',
						kanbanPosition: { listId: 'list', position: 0 },
						worldMapPosition: { lat: 1, lng: 2 },
					},
				],
			};
			const expectedCardTitles = ['Card'];

			return { board, expectedCardTitles };
		};

		it('should return the card without coordinates', () => {
			const { board, expectedCardTitles } = setup();

			const result = mapTaskcardsBoard(board, source);

			const cards = result.sections.flatMap((section) => section.cards);
			expect(cards.map((card) => card.title)).toEqual(expectedCardTitles);
			expect(cards[0].coordinates).toBeUndefined();
		});
	});

	describe('when the board is the timeline of the test boards', () => {
		const setup = () => {
			const board = readBoardFixture('board-timeline.json');
			const secondHtml = findDescription(board, 'This the second');
			const expectedSections: IntermediateSection[] = [
				{
					title: 'Timeline Test',
					cards: [
						{ title: 'This is the first card', color: undefined, elements: [] },
						{
							title: 'This the second',
							color: '#dddd3c',
							elements: [
								text(secondHtml),
								{ type: IntermediateElementType.LINK, url: 'https://www.fwu.de/404' },
								file('SVS.png', 'image/png', 3610, '474f5865-39d2-48e8-b13a-ec3c71c251d7'),
							],
						},
						{
							title: "I'm the third!",
							color: undefined,
							elements: [text('FWU link'), { type: IntermediateElementType.LINK, url: 'https://www.fwu.de' }],
						},
						{ title: '4th', color: '#3cdd3c', elements: [text('Is green')] },
						{
							title: '5th',
							color: undefined,
							elements: [
								text('Contains a file'),
								file('Hummel_bee.mp3', 'audio/mpeg', 994211, '272c606e-184b-4d70-80e3-4c2bd96cd244'),
							],
						},
						{ title: '6th', color: undefined, elements: [] },
						{ title: '', color: undefined, elements: [text('This has no title')] },
					],
				},
			];

			return { board, expectedSections };
		};

		it('should return one section with the title of the board and the cards in the order of the timeline', () => {
			const { board, expectedSections } = setup();

			const result = mapTaskcardsBoard(board, source);

			expect(result.sections).toEqual(expectedSections);
		});
	});

	describe('when cards of a timeline have no position on the timeline', () => {
		const setup = () => {
			const board = {
				type: 1,
				name: 'Timeline',
				cards: [
					{ title: 'No position', timeLinePosition: null },
					{ title: 'Second', timeLinePosition: { position: 1 } },
					{ title: 'Position of a wrong type', timeLinePosition: { position: '0' } },
					{ title: 'First', timeLinePosition: { position: 0 }, storyPosition: { position: 9 } },
				],
			};
			const expectedTitles = ['First', 'Second', 'No position', 'Position of a wrong type'];

			return { board, expectedTitles };
		};

		it('should put them last, in the order of the answer', () => {
			const { board, expectedTitles } = setup();

			const result = mapTaskcardsBoard(board, source);

			expect(result.sections.map((section) => section.cards.map((card) => card.title))).toEqual([expectedTitles]);
		});
	});

	describe('when a timeline has no cards', () => {
		const setup = () => {
			const board = { type: 1, name: 'Timeline' };
			const expectedSections: IntermediateSection[] = [{ title: board.name, cards: [] }];

			return { board, expectedSections };
		};

		it('should return one section without cards', () => {
			const { board, expectedSections } = setup();

			const result = mapTaskcardsBoard(board, source);

			expect(result.sections).toEqual(expectedSections);
		});
	});

	// The team has no test board of this type, so the answer is built by hand.
	describe('when the board is a blog', () => {
		const setup = () => {
			const board = {
				type: 4,
				name: 'Blog',
				lists: [],
				cards: [
					{ title: 'No position', description: 'Text', storyPosition: null },
					{ title: 'Third', storyPosition: { position: 2 } },
					{ title: 'First', storyPosition: { position: 0 }, link: 'https://www.fwu.de' },
					{ title: 'Second', storyPosition: { position: 1 }, timeLinePosition: { position: 0 } },
				],
			};
			const expectedSections: IntermediateSection[] = [
				{
					title: 'Blog',
					cards: [
						{
							title: 'First',
							color: undefined,
							elements: [{ type: IntermediateElementType.LINK, url: 'https://www.fwu.de' }],
						},
						{ title: 'Second', color: undefined, elements: [] },
						{ title: 'Third', color: undefined, elements: [] },
						{ title: 'No position', color: undefined, elements: [text('Text')] },
					],
				},
			];

			return { board, expectedSections };
		};

		it('should return one section with the title of the board and the cards in the order of the blog', () => {
			const { board, expectedSections } = setup();

			const result = mapTaskcardsBoard(board, source);

			expect(result.sections).toEqual(expectedSections);
		});
	});

	describe('when the board is the chalkboard of the test boards', () => {
		const setup = () => {
			const board = readBoardFixture('board-chalkboard.json');
			const expectedSections: IntermediateSection[] = [
				{
					title: 'Test Chalkboard',
					cards: [
						{
							title: 'Card on the top left',
							color: undefined,
							position: { top: 0, left: 23, width: 250, height: 223 },
							elements: [
								text('Contains the Katalog'),
								file('FWU_Katalog_kurz.pdf', 'application/pdf', 1684478, 'df31ea10-26e5-4900-91b2-7dab70ef2f7b'),
							],
						},
						{
							title: 'Top center',
							color: undefined,
							position: { top: 9, left: 1262, width: 618, height: 51 },
							elements: [],
						},
						{
							title: 'Right',
							color: '#3c3cdd',
							position: { top: 279, left: 2542, width: 250, height: 51 },
							elements: [
								text(findDescription(board, 'Right')),
								{ type: IntermediateElementType.LINK, url: 'https://en.wikipedia.org/wiki/Confucius' },
							],
						},
						{
							title: 'Central card',
							color: '#981b1b',
							position: { top: 502, left: 1352, width: 250, height: 72 },
							elements: [text('This is a red card')],
						},
						{
							title: 'Bottom left',
							color: undefined,
							position: { top: 841, left: 772, width: 250, height: 51 },
							elements: [
								{ type: IntermediateElementType.VIDEO_CONFERENCE },
								text('Both in here: Contact+Videocall'),
								{ type: IntermediateElementType.NOT_SUPPORTED, kind: TASKCARDS_NOT_SUPPORTED_KIND_CONTACT },
							],
						},
						{
							title: '',
							color: undefined,
							position: { top: 965, left: 1902, width: 250, height: 72 },
							elements: [text('Untitled, but in the bottom right')],
						},
					],
				},
			];
			const expectedConnections: IntermediateConnection[] = [
				{ from: { sectionIndex: 0, cardIndex: 0 }, to: { sectionIndex: 0, cardIndex: 3 }, label: undefined },
				{
					from: { sectionIndex: 0, cardIndex: 4 },
					to: { sectionIndex: 0, cardIndex: 3 },
					label: 'Some connection label in pink',
				},
			];

			return { board, expectedSections, expectedConnections };
		};

		it('should return one section with the title of the board and the cards from top to bottom', () => {
			const { board, expectedSections } = setup();

			const result = mapTaskcardsBoard(board, source);

			expect(result.sections).toEqual(expectedSections);
		});

		it('should return the connections with the places of their cards in the section', () => {
			const { board, expectedConnections } = setup();

			const result = mapTaskcardsBoard(board, source);

			expect(result.connections).toEqual(expectedConnections);
		});
	});

	describe('when cards of a chalkboard have the same height, no position or connections without a card of the board', () => {
		const setup = () => {
			const position = (top: unknown, left: unknown, connections?: unknown): JsonObject => {
				return { top, left, connections };
			};
			const board = {
				type: 2,
				cards: [
					{ title: 'No position', chalkBoardPosition: null },
					{ title: 'Bottom', chalkBoardPosition: position(50, 0, [{ fromId: 'bottom' }, 'connection']) },
					{ id: 'top-right', title: 'Top right', chalkBoardPosition: position(10, 30, [{ toId: 'bottom' }]) },
					{
						id: 'top-left',
						title: 'Top left',
						chalkBoardPosition: position(10, -5.5, [{ fromId: 'top-left', toId: 'not-on-the-board' }]),
					},
					{ title: 'Left of a wrong type', chalkBoardPosition: position(0, '0') },
					{ title: 'Bottom left', chalkBoardPosition: position(50, -1, 'connections') },
					{ title: 'Top that is not finite', chalkBoardPosition: position(Number.NaN, 0) },
				],
			};
			const expectedTitles = [
				'Top left',
				'Top right',
				'Bottom left',
				'Bottom',
				'No position',
				'Left of a wrong type',
				'Top that is not finite',
			];
			const expectedPositions = [
				{ top: 10, left: -5.5 },
				{ top: 10, left: 30 },
				{ top: 50, left: -1 },
				{ top: 50, left: 0 },
			];

			return { board, expectedTitles, expectedPositions };
		};

		it('should order cards of the same height from left to right and put the cards without position last', () => {
			const { board, expectedTitles } = setup();

			const result = mapTaskcardsBoard(board, source);

			expect(result.sections.map((section) => section.cards.map((card) => card.title))).toEqual([expectedTitles]);
		});

		it('should give a position only to the cards that have it', () => {
			const { board, expectedPositions } = setup();

			const result = mapTaskcardsBoard(board, source);

			expect(result.sections[0].cards.flatMap((card) => card.position ?? [])).toEqual(expectedPositions);
		});

		it('should return no connections', () => {
			const { board } = setup();

			const result = mapTaskcardsBoard(board, source);

			expect(result.connections).toBeUndefined();
		});
	});

	describe('when a card of a pinboard has a position on the chalkboard with a connection', () => {
		const setup = () => {
			const board = {
				type: 0,
				lists: [{ id: 'list', name: 'List', position: 0 }],
				cards: [
					{
						id: 'card',
						title: 'Card',
						kanbanPosition: { listId: 'list', position: 0 },
						chalkBoardPosition: { top: 1, left: 2, connections: [{ fromId: 'card', toId: 'card' }] },
					},
				],
			};

			return { board };
		};

		it('should return the card without the position and no connections', () => {
			const { board } = setup();

			const result = mapTaskcardsBoard(board, source);

			expect(result.sections[0].cards[0].position).toBeUndefined();
			expect(result.connections).toBeUndefined();
		});
	});

	describe.each([5, -1, null, undefined, '0', '3'])('when the board has the type %p', (type) => {
		const setup = () => {
			const board = { type };

			return { board };
		};

		it('should reject the job with the reason that the board type is not supported', () => {
			const { board } = setup();

			let error: unknown;
			try {
				mapTaskcardsBoard(board, source);
			} catch (thrownError: unknown) {
				error = thrownError;
			}

			expect(error).toBeInstanceOf(BoardImportJobRejectedError);
			expect(error).toHaveProperty('reason', BoardImportJobLogReason.SOURCE_BOARD_TYPE_NOT_SUPPORTED);
		});
	});
});
