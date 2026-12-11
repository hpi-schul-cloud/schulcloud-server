import { sanitizeRichText } from '@shared/controller/transformer';
import { InputFormat } from '@shared/domain/types';
import { intermediateBoardFactory } from '../../testing';
import {
	BOARD_PLAN_VERSION,
	type BoardImportNote,
	BoardImportNoteType,
	type BoardPlan,
	IntermediateAnnotationType,
	type IntermediateCard,
	type IntermediateElement,
	IntermediateElementType,
	IntermediateSectionWidth,
	PlannedBoardLayout,
	type PlannedCard,
	PlannedCardColor,
	PlannedElementType,
} from '../type';
import {
	BOARD_TITLE_FALLBACK,
	BOARD_TITLE_MAX_LENGTH,
	BoardImportPlannerService,
} from './board-import-planner.service';

describe(BoardImportPlannerService.name, () => {
	const service = new BoardImportPlannerService();

	describe('plan', () => {
		describe('when the board has sections with cards and text', () => {
			const setup = () => {
				const html = '<p>Text <strong>bold</strong></p>';
				const board = intermediateBoardFactory.build({
					title: 'Board',
					sections: [
						{
							title: 'First',
							cards: [
								{ title: 'Card 1', elements: [{ type: IntermediateElementType.TEXT, html }] },
								{ title: 'Card 2', elements: [] },
							],
						},
						{ title: 'Second', cards: [{ title: '', elements: [{ type: IntermediateElementType.TEXT, html }] }] },
					],
				});
				const expectedPlan: BoardPlan = {
					version: BOARD_PLAN_VERSION,
					title: 'Board',
					layout: PlannedBoardLayout.COLUMNS,
					columns: [
						{
							title: 'First',
							cards: [
								{ title: 'Card 1', elements: [{ type: PlannedElementType.TEXT, html }] },
								{ title: 'Card 2', elements: [] },
							],
						},
						{ title: 'Second', cards: [{ title: '', elements: [{ type: PlannedElementType.TEXT, html }] }] },
					],
					notes: [],
				};

				return { board, expectedPlan };
			};

			it('should plan one column for each section and one card for each card, in the order of the source', () => {
				const { board, expectedPlan } = setup();

				const result = service.plan(board);

				expect(result).toEqual(expectedPlan);
			});

			it('should write no notes', () => {
				const { board } = setup();

				const result = service.plan(board);

				expect(result.notes).toEqual([]);
			});
		});

		describe('when the title of the board has the maximum length', () => {
			const setup = () => {
				const title = 'a'.repeat(BOARD_TITLE_MAX_LENGTH);
				const board = intermediateBoardFactory.build({ title });

				return { board, title };
			};

			it('should keep the title and write no note', () => {
				const { board, title } = setup();

				const result = service.plan(board);

				expect(result.title).toEqual(title);
				expect(result.notes).toEqual([]);
			});
		});

		describe('when the title of the board is too long', () => {
			const setup = () => {
				const expectedTitle = 'a'.repeat(BOARD_TITLE_MAX_LENGTH);
				const board = intermediateBoardFactory.build({ title: `${expectedTitle}b` });
				const expectedNotes: BoardImportNote[] = [{ type: BoardImportNoteType.BOARD_TITLE_SHORTENED }];

				return { board, expectedTitle, expectedNotes };
			};

			it('should shorten the title to the maximum length', () => {
				const { board, expectedTitle } = setup();

				const result = service.plan(board);

				expect(result.title).toEqual(expectedTitle);
			});

			it('should write a note', () => {
				const { board, expectedNotes } = setup();

				const result = service.plan(board);

				expect(result.notes).toEqual(expectedNotes);
			});
		});

		describe('when a long title has characters of two UTF-16 code units', () => {
			const setup = () => {
				const expectedTitle = '😀'.repeat(BOARD_TITLE_MAX_LENGTH);
				const board = intermediateBoardFactory.build({ title: `${expectedTitle}😀` });

				return { board, expectedTitle };
			};

			it('should count each of these characters once and keep it whole', () => {
				const { board, expectedTitle } = setup();

				const result = service.plan(board);

				expect(result.title).toEqual(expectedTitle);
			});
		});

		describe.each(['', ' \n '])('when the title of the board is %j', (title) => {
			const setup = () => {
				const board = intermediateBoardFactory.build({ title });

				return { board };
			};

			it('should use the fallback title and write no note', () => {
				const { board } = setup();

				const result = service.plan(board);

				expect(result.title).toEqual(BOARD_TITLE_FALLBACK);
				expect(result.notes).toEqual([]);
			});
		});

		describe.each(['<Mathe>', '&lt;Mathe&gt;'])('when the title of the board is %j', (title) => {
			const setup = () => {
				const board = intermediateBoardFactory.build({ title });
				const expectedNotes: BoardImportNote[] = [{ type: BoardImportNoteType.BOARD_TITLE_REPLACED }];

				return { board, expectedNotes };
			};

			it('should use the fallback title and write a note', () => {
				const { board, expectedNotes } = setup();

				const result = service.plan(board);

				expect(result.title).toEqual(BOARD_TITLE_FALLBACK);
				expect(result.notes).toEqual(expectedNotes);
			});
		});

		describe('when the title of the board has HTML', () => {
			const setup = () => {
				const board = intermediateBoardFactory.build({ title: '<b>Mathe</b> &amp; Physik' });
				const expectedTitle = 'Mathe & Physik';

				return { board, expectedTitle };
			};

			it('should use the text without HTML and write no note', () => {
				const { board, expectedTitle } = setup();

				const result = service.plan(board);

				expect(result.title).toEqual(expectedTitle);
				expect(result.notes).toEqual([]);
			});
		});

		describe('when the title of the board has more HTML than the maximum length', () => {
			const setup = () => {
				const expectedTitle = 'Mathe 5a';
				const board = intermediateBoardFactory.build({
					title: `<span style="${'color: red; '.repeat(BOARD_TITLE_MAX_LENGTH)}">${expectedTitle}</span>`,
				});

				return { board, expectedTitle };
			};

			it('should keep the text and write no note', () => {
				const { board, expectedTitle } = setup();

				const result = service.plan(board);

				expect(result.title).toEqual(expectedTitle);
				expect(result.notes).toEqual([]);
			});
		});

		describe('when titles have line breaks', () => {
			const setup = () => {
				const board = intermediateBoardFactory.build({
					title: ' Board\r\ntitle ',
					sections: [{ title: 'Section \n title', cards: [{ title: 'Card\n\n title\n', elements: [] }] }],
				});
				const expectedPlan: BoardPlan = {
					version: BOARD_PLAN_VERSION,
					title: 'Board title',
					layout: PlannedBoardLayout.LIST,
					columns: [{ title: 'Section title', cards: [{ title: 'Card title', elements: [] }] }],
					notes: [],
				};

				return { board, expectedPlan };
			};

			it('should replace each line break with one space', () => {
				const { board, expectedPlan } = setup();

				const result = service.plan(board);

				expect(result).toEqual(expectedPlan);
			});
		});

		describe('when titles of a section and a card are longer than the maximum length of the board title', () => {
			const setup = () => {
				const title = 'a'.repeat(BOARD_TITLE_MAX_LENGTH + 1);
				const board = intermediateBoardFactory.build({ sections: [{ title, cards: [{ title, elements: [] }] }] });

				return { board, title };
			};

			it('should keep the titles', () => {
				const { board, title } = setup();

				const result = service.plan(board);

				expect(result.columns).toEqual([{ title, cards: [{ title, elements: [] }] }]);
				expect(result.notes).toEqual([]);
			});
		});

		describe('when the board has a description', () => {
			const setup = () => {
				const board = intermediateBoardFactory.build({ description: 'Description' });
				const expectedNotes: BoardImportNote[] = [{ type: BoardImportNoteType.BOARD_DESCRIPTION_LEFT_OUT }];

				return { board, expectedNotes };
			};

			it('should write a note', () => {
				const { board, expectedNotes } = setup();

				const result = service.plan(board);

				expect(result.notes).toEqual(expectedNotes);
			});
		});

		describe('when a section has a description and a card has a label', () => {
			const setup = () => {
				const board = intermediateBoardFactory.build({
					sections: [
						{
							title: 'Section',
							description: 'Description of the section',
							cards: [
								{ title: 'Card', label: 'Label', elements: [] },
								{ title: 'Card without label', label: '  ', elements: [] },
							],
						},
						{ title: 'Section without description', description: ' ', cards: [] },
					],
				});
				const expectedNotes: BoardImportNote[] = [
					{ type: BoardImportNoteType.SECTION_DESCRIPTION_LEFT_OUT, sectionTitle: 'Section' },
					{ type: BoardImportNoteType.CARD_LABEL_LEFT_OUT, sectionTitle: 'Section', cardTitle: 'Card' },
				];

				return { board, expectedNotes };
			};

			it('should write a note for the description and for the label', () => {
				const { board, expectedNotes } = setup();

				const result = service.plan(board);

				expect(result.notes).toEqual(expectedNotes);
			});

			it('should not put the description and the label into the plan', () => {
				const { board } = setup();

				const result = service.plan(board);

				const plan = JSON.stringify({ ...result, notes: [] });
				expect(plan).not.toContain('Description of the section');
				expect(plan).not.toContain('Label');
			});
		});

		describe('when the board, sections and cards have properties that a board cannot have', () => {
			const setup = () => {
				const board = intermediateBoardFactory.build({
					title: 'Board',
					tags: ['tag'],
					background: { color: '#123456', imageUrl: 'https://source.example/image.jpg' },
					fontFamily: 'Arial',
					sections: [
						{
							title: 'Section',
							width: IntermediateSectionWidth.DOUBLE,
							titleHidden: true,
							cards: [{ title: 'Card', colorFilled: true, titleHidden: true, elements: [] }],
						},
					],
				});
				const expectedPlan: BoardPlan = {
					version: BOARD_PLAN_VERSION,
					title: 'Board',
					layout: PlannedBoardLayout.LIST,
					columns: [{ title: 'Section', cards: [{ title: 'Card', elements: [] }] }],
					notes: [],
				};

				return { board, expectedPlan };
			};

			it('should plan the section and the card as all others and write no notes', () => {
				const { board, expectedPlan } = setup();

				const result = service.plan(board);

				expect(result).toEqual(expectedPlan);
			});
		});

		describe('when sections and cards are not shown to all readers in the source', () => {
			const setup = () => {
				const board = intermediateBoardFactory.build({
					sections: [
						{
							title: 'Hidden section',
							hidden: true,
							cards: [
								{ title: 'Hidden card', hidden: true, elements: [] },
								{ title: 'Card with hidden content', contentHidden: true, elements: [] },
								{ title: 'Protected card', passwordProtected: true, elements: [] },
								{ title: 'Card shown from a date', visibleFrom: '2026-12-24', elements: [] },
								{ title: 'Card shown until a date', visibleUntil: '2026-12-31', elements: [] },
								{
									title: 'Card shown to all readers',
									hidden: false,
									contentHidden: false,
									passwordProtected: false,
									visibleFrom: ' ',
									elements: [],
								},
							],
						},
						{ title: 'Section shown from a date', visibleFrom: '2026-12-24', cards: [] },
						{ title: 'Section shown until a date', visibleUntil: '2026-12-31', cards: [] },
						{ title: 'Section shown to all readers', hidden: false, cards: [] },
					],
				});
				const type = BoardImportNoteType.ACCESS_RESTRICTION_LEFT_OUT;
				const sectionTitle = 'Hidden section';
				const expectedNotes: BoardImportNote[] = [
					{ type, sectionTitle },
					{ type, sectionTitle, cardTitle: 'Hidden card' },
					{ type, sectionTitle, cardTitle: 'Card with hidden content' },
					{ type, sectionTitle, cardTitle: 'Protected card' },
					{ type, sectionTitle, cardTitle: 'Card shown from a date' },
					{ type, sectionTitle, cardTitle: 'Card shown until a date' },
					{ type, sectionTitle: 'Section shown from a date' },
					{ type, sectionTitle: 'Section shown until a date' },
				];

				return { board, expectedNotes };
			};

			it('should write a note for each of them', () => {
				const { board, expectedNotes } = setup();

				const result = service.plan(board);

				expect(result.notes).toEqual(expectedNotes);
			});

			it('should plan them as all others', () => {
				const { board } = setup();

				const result = service.plan(board);

				expect(result.columns.map((column) => column.cards.length)).toEqual([6, 0, 0, 0]);
			});
		});

		describe('when a section has empty cards', () => {
			const setup = () => {
				const emptyCard: IntermediateCard = { title: '', elements: [] };
				const cardWithTitle: IntermediateCard = { title: 'Card', elements: [] };
				const board = intermediateBoardFactory.build({
					sections: [
						{ title: 'First', cards: [emptyCard, cardWithTitle, { title: ' \n', elements: [] }] },
						{ title: 'Second', cards: [emptyCard] },
						{ title: 'Third', cards: [] },
					],
				});
				const expectedColumns = [
					{ title: 'First', cards: [{ title: 'Card', elements: [] }] },
					{ title: 'Second', cards: [] },
					{ title: 'Third', cards: [] },
				];

				return { board, expectedColumns };
			};

			it('should leave out the empty cards and keep the empty sections', () => {
				const { board, expectedColumns } = setup();

				const result = service.plan(board);

				expect(result.columns).toEqual(expectedColumns);
			});

			it('should write no notes', () => {
				const { board } = setup();

				const result = service.plan(board);

				expect(result.notes).toEqual([]);
			});
		});

		describe('when cards have a video conference', () => {
			const setup = () => {
				const html = '<p>Text</p>';
				const title = 'Card';
				const board = intermediateBoardFactory.build({
					sections: [
						{
							title: 'Section',
							cards: [
								{
									title,
									elements: [
										{ type: IntermediateElementType.VIDEO_CONFERENCE },
										{ type: IntermediateElementType.TEXT, html },
									],
								},
								{ title: '', elements: [{ type: IntermediateElementType.VIDEO_CONFERENCE }] },
							],
						},
					],
				});
				const expectedCards = [
					{
						title,
						elements: [
							{ type: PlannedElementType.VIDEO_CONFERENCE, title },
							{ type: PlannedElementType.TEXT, html },
						],
					},
					{ title: '', elements: [{ type: PlannedElementType.VIDEO_CONFERENCE, title: '' }] },
				];

				return { board, expectedCards };
			};

			it('should plan a video conference element with the title of the card, at the position of the source', () => {
				const { board, expectedCards } = setup();

				const result = service.plan(board);

				expect(result.columns[0].cards).toEqual(expectedCards);
			});

			it('should write no note', () => {
				const { board } = setup();

				const result = service.plan(board);

				expect(result.notes).toEqual([]);
			});
		});

		describe('when a card with a video conference has HTML in its title', () => {
			const setup = () => {
				const title = 'Tom &amp; <b>Jerry</b>';
				const board = intermediateBoardFactory.build({
					sections: [
						{ title: 'Section', cards: [{ title, elements: [{ type: IntermediateElementType.VIDEO_CONFERENCE }] }] },
					],
				});
				const expectedElements = [{ type: PlannedElementType.VIDEO_CONFERENCE, title: 'Tom & Jerry' }];

				return { board, title, expectedElements };
			};

			it('should keep the title of the card and plan the video conference with the title that the board shows', () => {
				const { board, title, expectedElements } = setup();

				const result = service.plan(board);

				expect(result.columns[0].cards).toEqual([{ title, elements: expectedElements }]);
			});
		});

		describe('when texts have formats that the text element does not know', () => {
			const setup = () => {
				const toText = (html: string): IntermediateElement => {
					return { type: IntermediateElementType.TEXT, html };
				};
				const board = intermediateBoardFactory.build({
					sections: [
						{
							title: 'Section',
							cards: [
								{ title: 'First', elements: [toText('<div style="text-align:center">Centre</div>')] },
								{ title: 'Second', elements: [toText('<h1>Heading</h1><strike>Text</strike>')] },
								{ title: 'Third', elements: [toText('<font size="7">Large</font>')] },
							],
						},
					],
				});
				const expectedTexts = ['<p>Centre</p>', '<h4>Heading</h4><p><s>Text</s></p>', '<p>Large</p>'];
				const expectedNotes: BoardImportNote[] = [{ type: BoardImportNoteType.TEXT_FORMATTING_LOST }];

				return { board, expectedTexts, expectedNotes };
			};

			it('should plan the texts with the formats of the text element', () => {
				const { board, expectedTexts } = setup();

				const result = service.plan(board);

				const elements = result.columns.flatMap((column) => column.cards.flatMap((card) => card.elements));
				expect(elements).toEqual(
					expectedTexts.map((html) => {
						return { type: PlannedElementType.TEXT, html };
					})
				);
			});

			it('should add one note for the board', () => {
				const { board, expectedNotes } = setup();

				const result = service.plan(board);

				expect(result.notes).toEqual(expectedNotes);
			});
		});

		describe('when a text has no content after the conversion', () => {
			const setup = () => {
				const board = intermediateBoardFactory.build({
					sections: [
						{
							title: 'Section',
							cards: [{ title: 'Card', elements: [{ type: IntermediateElementType.TEXT, html: '<div><br></div>' }] }],
						},
					],
				});

				return { board };
			};

			it('should plan no text element', () => {
				const { board } = setup();

				const result = service.plan(board);

				expect(result.columns[0].cards[0].elements).toEqual([]);
			});
		});

		describe('when cards have elements that the board cannot get', () => {
			const setup = () => {
				const html = '<p>Text</p>';
				const board = intermediateBoardFactory.build({
					sections: [
						{
							title: 'Section',
							cards: [
								{
									title: 'Card',
									elements: [
										{ type: IntermediateElementType.TEXT, html },
										{ type: IntermediateElementType.FILE, name: 'file.pdf' },
										{ type: IntermediateElementType.NOT_SUPPORTED, kind: 'contact' },
									],
								},
								{ title: '', elements: [{ type: IntermediateElementType.FILE, name: 'file.pdf' }] },
							],
						},
					],
				});
				const expectedColumns = [
					{ title: 'Section', cards: [{ title: 'Card', elements: [{ type: PlannedElementType.TEXT, html }] }] },
				];
				const place = { sectionTitle: 'Section', cardTitle: 'Card' };
				const type = BoardImportNoteType.ELEMENT_LEFT_OUT;
				const expectedNotes: BoardImportNote[] = [
					{ type, ...place, elementType: IntermediateElementType.FILE },
					{ type, ...place, elementType: IntermediateElementType.NOT_SUPPORTED, elementKind: 'contact' },
					{ type, sectionTitle: 'Section', cardTitle: '', elementType: IntermediateElementType.FILE },
				];

				return { board, expectedColumns, expectedNotes };
			};

			it('should plan only the other elements and leave out a card that has nothing left', () => {
				const { board, expectedColumns } = setup();

				const result = service.plan(board);

				expect(result.columns).toEqual(expectedColumns);
			});

			it('should write a note with the place for each element that it leaves out', () => {
				const { board, expectedNotes } = setup();

				const result = service.plan(board);

				expect(result.notes).toEqual(expectedNotes);
			});
		});

		describe('when a card has H5P files', () => {
			const setup = () => {
				const fileUrl = 'https://files.source.example/attachments/1';
				const h5pUrl = 'https://files.source.example/h5p/exercise.H5P?signature=1';
				const board = intermediateBoardFactory.build({
					sections: [
						{
							title: 'Section',
							cards: [
								{
									title: 'Card',
									elements: [
										{ type: IntermediateElementType.TEXT, html: '<p>Before</p>' },
										{ type: IntermediateElementType.FILE, name: 'Exercise.h5p', url: fileUrl, sizeInBytes: 1 },
										{ type: IntermediateElementType.FILE, name: 'Caption of the exercise', url: h5pUrl },
										{ type: IntermediateElementType.FILE, name: 'h5p.pdf', url: fileUrl },
										{ type: IntermediateElementType.FILE, name: 'Caption', url: 'h5p/exercise.h5p' },
									],
								},
							],
						},
					],
				});
				const type = PlannedElementType.FILE;
				const expectedElements = [
					{ type: PlannedElementType.TEXT, html: '<p>Before</p>' },
					{ type, url: fileUrl, name: 'Exercise.h5p', sizeInBytes: 1, isH5p: true },
					{ type, url: h5pUrl, name: 'Caption of the exercise', isH5p: true },
					{ type, url: fileUrl, name: 'h5p.pdf' },
					{ type, url: 'h5p/exercise.h5p', name: 'Caption' },
				];

				return { board, expectedElements };
			};

			it('should mark each file with the extension of H5P in its name or address, plan no other element and write no note', () => {
				const { board, expectedElements } = setup();

				const result = service.plan(board);

				expect(result.columns[0].cards[0].elements).toStrictEqual(expectedElements);
				expect(result.notes).toEqual([]);
			});
		});

		describe('when a card has a collaborative text without an address of its text', () => {
			const setup = (url?: string) => {
				const board = intermediateBoardFactory.build({
					sections: [
						{
							title: 'Section',
							cards: [
								{
									title: 'Card',
									elements: [{ type: IntermediateElementType.COLLABORATIVE_TEXT, ...(url !== undefined && { url }) }],
								},
							],
						},
					],
				});
				const expectedEditor = { type: PlannedElementType.COLLABORATIVE_TEXT_EDITOR };
				const expectedNotes: BoardImportNote[] = [
					{
						type: BoardImportNoteType.ELEMENT_SIMPLIFIED,
						sectionTitle: 'Section',
						cardTitle: 'Card',
						elementType: IntermediateElementType.COLLABORATIVE_TEXT,
					},
				];

				return { board, expectedEditor, expectedNotes };
			};

			it('should plan a link to the text in the source and an editor', () => {
				const url = 'https://team.example.com/p/pad';
				const { board, expectedEditor } = setup(url);

				const result = service.plan(board);

				expect(result.columns[0].cards[0].elements).toEqual([{ type: PlannedElementType.LINK, url }, expectedEditor]);
			});

			it.each([undefined, 'javascript:alert(1)'])('should plan only the editor for the address %s', (url) => {
				const { board, expectedEditor } = setup(url);

				const result = service.plan(board);

				expect(result.columns[0].cards[0].elements).toEqual([expectedEditor]);
			});

			it('should write a note that the element is simplified', () => {
				const { board, expectedNotes } = setup();

				const result = service.plan(board);

				expect(result.notes).toEqual(expectedNotes);
			});
		});

		describe('when a card has a collaborative text with an address of its text', () => {
			const setup = (url?: string) => {
				const textUrl = 'https://team.example.com/p/pad/export/html';
				const board = intermediateBoardFactory.build({
					sections: [
						{
							title: 'Section',
							cards: [
								{
									title: 'Card',
									elements: [
										{ type: IntermediateElementType.COLLABORATIVE_TEXT, textUrl, ...(url !== undefined && { url }) },
									],
								},
							],
						},
					],
				});

				return { board, textUrl };
			};

			it('should plan only an editor with the address of the text and the address in the source', () => {
				const url = 'https://team.example.com/p/pad';
				const { board, textUrl } = setup(url);

				const result = service.plan(board);

				expect(result.columns[0].cards[0].elements).toEqual([
					{ type: PlannedElementType.COLLABORATIVE_TEXT_EDITOR, source: { url, textUrl } },
				]);
			});

			it('should write no note', () => {
				const { board } = setup('https://team.example.com/p/pad');

				const result = service.plan(board);

				expect(result.notes).toEqual([]);
			});

			it.each([undefined, 'javascript:alert(1)'])(
				'should plan an empty editor with a note for the address %s',
				(url) => {
					const { board } = setup(url);

					const result = service.plan(board);

					expect(result.columns[0].cards[0].elements).toEqual([{ type: PlannedElementType.COLLABORATIVE_TEXT_EDITOR }]);
					expect(result.notes).toHaveLength(1);
				}
			);
		});

		describe('when a card has an element without a type in the model that has a text', () => {
			const setup = (html: string) => {
				const board = intermediateBoardFactory.build({
					sections: [
						{
							title: 'Section',
							cards: [
								{ title: 'Card', elements: [{ type: IntermediateElementType.NOT_SUPPORTED, kind: 'poll', html }] },
							],
						},
					],
				});
				const note = {
					sectionTitle: 'Section',
					cardTitle: 'Card',
					elementType: IntermediateElementType.NOT_SUPPORTED,
					elementKind: 'poll',
				};

				return { board, note };
			};

			it('should plan the text and write a note that the element is simplified', () => {
				const html = '<ul><li>A</li><li>B</li></ul>';
				const { board, note } = setup(html);

				const result = service.plan(board);

				expect(result.columns[0].cards[0].elements).toEqual([{ type: PlannedElementType.TEXT, html }]);
				expect(result.notes).toEqual([{ type: BoardImportNoteType.ELEMENT_SIMPLIFIED, ...note }]);
			});

			it('should leave out the element when the text has no content after the conversion', () => {
				const { board, note } = setup('<script>alert(1)</script>');

				const result = service.plan(board);

				expect(result.columns).toEqual([{ title: 'Section', cards: [{ title: 'Card', elements: [] }] }]);
				expect(result.notes).toEqual([{ type: BoardImportNoteType.ELEMENT_LEFT_OUT, ...note }]);
			});
		});

		describe('when cards have files', () => {
			const setup = () => {
				const url = 'https://files.source.example/attachments/1';
				const board = intermediateBoardFactory.build({
					sections: [
						{
							title: 'Section',
							cards: [
								{
									title: 'Card',
									elements: [
										{
											type: IntermediateElementType.FILE,
											name: 'photo.jpg',
											url,
											mimeType: 'image/jpeg',
											sizeInBytes: 1,
										},
										{ type: IntermediateElementType.FILE, name: ' two\nlines.pdf ', url },
										{
											type: IntermediateElementType.FILE,
											name: 'bat.png',
											url,
											caption: ' A bat\nat night ',
											alternativeText: ' Bat ',
										},
										{ type: IntermediateElementType.FILE, name: 'empty.png', url, caption: ' ', alternativeText: '' },
										{ type: IntermediateElementType.FILE, name: 'no-address.pdf' },
									],
								},
							],
						},
					],
				});
				const type = PlannedElementType.FILE;
				const expectedElements = [
					{ type, url, name: 'photo.jpg', mimeType: 'image/jpeg', sizeInBytes: 1 },
					{ type, url, name: 'two lines.pdf' },
					{ type, url, name: 'bat.png', caption: 'A bat at night', alternativeText: 'Bat' },
					{ type, url, name: 'empty.png' },
				];
				const expectedNotes: BoardImportNote[] = [
					{
						type: BoardImportNoteType.ELEMENT_LEFT_OUT,
						sectionTitle: 'Section',
						cardTitle: 'Card',
						elementType: IntermediateElementType.FILE,
					},
				];

				return { board, expectedElements, expectedNotes };
			};

			it('should plan a file element with the values of the source for each file that has an address', () => {
				const { board, expectedElements } = setup();

				const result = service.plan(board);

				expect(result.columns[0].cards[0].elements).toStrictEqual(expectedElements);
			});

			it('should write a note only for the file that has no address', () => {
				const { board, expectedNotes } = setup();

				const result = service.plan(board);

				expect(result.notes).toEqual(expectedNotes);
			});
		});

		describe('when cards have places', () => {
			const setup = () => {
				const board = intermediateBoardFactory.build({
					sections: [
						{
							title: 'Section',
							cards: [
								{
									title: 'Card',
									elements: [
										{ type: IntermediateElementType.LOCATION, name: ' Tom & Jerry\n<b>Park</b> ' },
										{ type: IntermediateElementType.LOCATION, name: ' ' },
									],
								},
							],
						},
					],
				});
				const expectedElements = [
					{
						type: PlannedElementType.TEXT,
						html: '<p>📍 <a href="https://www.openstreetmap.org/search?query=Tom%20%26%20Jerry%20%3Cb%3EPark%3C%2Fb%3E" target="_blank" rel="noopener noreferrer">Tom &amp; Jerry &lt;b&gt;Park&lt;/b&gt;</a></p>',
					},
				];
				const place = { sectionTitle: 'Section', cardTitle: 'Card', elementType: IntermediateElementType.LOCATION };
				const expectedNotes: BoardImportNote[] = [
					{ type: BoardImportNoteType.ELEMENT_SIMPLIFIED, ...place },
					{ type: BoardImportNoteType.ELEMENT_LEFT_OUT, ...place },
				];

				return { board, expectedElements, expectedNotes };
			};

			it('should plan a text element with a map search link for each place that has a name', () => {
				const { board, expectedElements } = setup();

				const result = service.plan(board);

				expect(result.columns[0].cards[0].elements).toStrictEqual(expectedElements);
			});

			it('should write a note for the place that became text and for the place that it leaves out', () => {
				const { board, expectedNotes } = setup();

				const result = service.plan(board);

				expect(result.notes).toEqual(expectedNotes);
			});
		});

		describe('when cards have links', () => {
			const setupBoard = (urls: string[]) => {
				const html = '<p>Text</p>';
				const linkElements: IntermediateElement[] = urls.map((url) => {
					return { type: IntermediateElementType.LINK, url };
				});
				const board = intermediateBoardFactory.build({
					sections: [
						{
							title: 'Section',
							cards: [{ title: 'Card', elements: [{ type: IntermediateElementType.TEXT, html }, ...linkElements] }],
						},
					],
				});
				const textElement = { type: PlannedElementType.TEXT, html };
				const place = { sectionTitle: 'Section', cardTitle: 'Card' };

				return { board, textElement, place };
			};

			describe('when the links have a permitted protocol', () => {
				const setup = () => {
					const { board, textElement } = setupBoard([
						'https://example.com/page?a=1&b=2',
						'http://example.com',
						'mailto:teacher@example.com',
						' www.example.com/page ',
						'example.com/redirect?to=https://example.org',
						'//example.com/shared',
					]);
					const expectedElements = [
						textElement,
						{ type: PlannedElementType.LINK, url: 'https://example.com/page?a=1&b=2' },
						{ type: PlannedElementType.LINK, url: 'http://example.com/' },
						{ type: PlannedElementType.LINK, url: 'mailto:teacher@example.com' },
						{ type: PlannedElementType.LINK, url: 'https://www.example.com/page' },
						{ type: PlannedElementType.LINK, url: 'https://example.com/redirect?to=https://example.org' },
						{ type: PlannedElementType.LINK, url: 'https://example.com/shared' },
					];

					return { board, expectedElements };
				};

				it('should plan a link element at the position of the source', () => {
					const { board, expectedElements } = setup();

					const result = service.plan(board);

					expect(result.columns[0].cards[0].elements).toEqual(expectedElements);
				});

				it('should write no notes', () => {
					const { board } = setup();

					const result = service.plan(board);

					expect(result.notes).toEqual([]);
				});
			});

			describe('when the links have another protocol or are not parseable', () => {
				const setup = () => {
					const urls = [
						'javascript:alert(1)',
						'tel:110',
						'sms:123',
						'ftp://example.com/file',
						'data:text/html,page',
						'https://',
						'/path',
						'../page',
						'#anchor',
						'',
					];
					const { board, textElement, place } = setupBoard(urls);
					const expectedNotes: BoardImportNote[] = urls.map(() => {
						return {
							type: BoardImportNoteType.ELEMENT_LEFT_OUT,
							...place,
							elementType: IntermediateElementType.LINK,
						};
					});

					return { board, textElement, expectedNotes };
				};

				it('should leave out the links', () => {
					const { board, textElement } = setup();

					const result = service.plan(board);

					expect(result.columns[0].cards[0].elements).toEqual([textElement]);
				});

				it('should write a note with the place for each link', () => {
					const { board, expectedNotes } = setup();

					const result = service.plan(board);

					expect(result.notes).toEqual(expectedNotes);
				});
			});
		});

		describe('when sections and cards have a colour', () => {
			const setup = () => {
				const green = '#4caf50';
				const blue = '#2196f3';
				const board = intermediateBoardFactory.build({
					sections: [
						{
							title: 'Green section',
							color: green,
							cards: [
								{ title: 'Card with its own colour', color: blue, elements: [] },
								{ title: 'Card without colour', elements: [] },
								{ title: 'Card that is almost white', color: '#fafafa', elements: [] },
								{ title: 'Card with a colour that is not readable', color: 'no colour', elements: [] },
								{ title: 'Card that is transparent', color: 'transparent', elements: [] },
								{ title: 'Card that is semi-transparent', color: 'rgba(33, 150, 243, 0.5)', elements: [] },
							],
						},
						{
							title: 'Section without colour',
							cards: [
								{ title: 'Card with its own colour', color: blue, elements: [] },
								{ title: 'Card without colour', elements: [] },
							],
						},
					],
				});

				return { board };
			};

			const planCards = (): PlannedCard[][] => {
				const { board } = setup();

				const result = service.plan(board);

				const cards = result.columns.map((column) => column.cards);

				return cards;
			};

			it('should give a card the card colour that is nearest to its own colour', () => {
				const [[cardInGreenSection], [cardInSectionWithoutColor]] = planCards();

				expect(cardInGreenSection.color).toBe(PlannedCardColor.BLUE);
				expect(cardInSectionWithoutColor.color).toBe(PlannedCardColor.BLUE);
			});

			it('should give a card without colour the colour of its section', () => {
				const [[, cardWithoutColor]] = planCards();

				expect(cardWithoutColor.color).toBe(PlannedCardColor.GREEN);
			});

			it('should give a card with a colour that is not readable the colour of its section', () => {
				const [[, , , cardWithUnreadableColor]] = planCards();

				expect(cardWithUnreadableColor.color).toBe(PlannedCardColor.GREEN);
			});

			it('should give a transparent card the colour of its section', () => {
				const [[, , , , transparentCard]] = planCards();

				expect(transparentCard.color).toBe(PlannedCardColor.GREEN);
			});

			it('should give a semi-transparent card the card colour of its own colour and not of its section', () => {
				const [[, , , , , semiTransparentCard]] = planCards();

				expect(semiTransparentCard.color).toBe(PlannedCardColor.BLUE);
			});

			it('should give no colour to a card that is almost white', () => {
				const [[, , cardThatIsAlmostWhite]] = planCards();

				expect(cardThatIsAlmostWhite).not.toHaveProperty('color');
			});

			it('should give no colour to a card when the card and its section have no colour', () => {
				const [, [, cardWithoutColor]] = planCards();

				expect(cardWithoutColor).not.toHaveProperty('color');
			});

			it('should write one note for the board that formatting is lost', () => {
				const { board } = setup();

				const result = service.plan(board);

				expect(result.notes).toEqual([{ type: BoardImportNoteType.TEXT_FORMATTING_LOST }]);
			});
		});

		describe('when no card gets a colour', () => {
			it('should write no note', () => {
				const board = intermediateBoardFactory.build({
					sections: [
						{ title: 'Section without cards', color: '#4caf50', cards: [] },
						{ title: 'Section', cards: [{ title: 'Card that is almost white', color: '#fafafa', elements: [] }] },
					],
				});

				const result = service.plan(board);

				expect(result.notes).toEqual([]);
			});
		});

		describe('when the source shows content in a way that the board does not have', () => {
			const setupCard = (card: Partial<IntermediateCard>) => {
				const board = intermediateBoardFactory.build({
					sections: [{ title: 'Section', cards: [{ title: 'Card', elements: [], ...card }] }],
				});
				const expectedNotes: BoardImportNote[] = [{ type: BoardImportNoteType.TEXT_FORMATTING_LOST }];

				return { board, expectedNotes };
			};

			it.each<[string, Partial<IntermediateCard>]>([
				['a collapsed card', { collapsed: true }],
				[
					'a text that the source reads aloud',
					{ elements: [{ type: IntermediateElementType.TEXT, html: '<p>a</p>', readAloud: true }] },
				],
				['a tooltip', { elements: [{ type: IntermediateElementType.TEXT, html: '<p><abbr>a (b)</abbr></p>' }] }],
				[
					'a link that the source shows as a page',
					{ elements: [{ type: IntermediateElementType.LINK, url: 'https://example.com', embedded: true }] },
				],
			])('should write one note for the board that formatting is lost for %s', (_name, card) => {
				const { board, expectedNotes } = setupCard(card);

				const result = service.plan(board);

				expect(result.notes).toEqual(expectedNotes);
			});

			it('should write the note once for more of them', () => {
				const { board, expectedNotes } = setupCard({
					collapsed: true,
					color: '#2196f3',
					elements: [{ type: IntermediateElementType.TEXT, html: '<p><small>a</small></p>', readAloud: true }],
				});

				const result = service.plan(board);

				expect(result.notes).toEqual(expectedNotes);
			});

			it('should write no note for an embedded link that the board does not get', () => {
				const { board } = setupCard({
					elements: [{ type: IntermediateElementType.LINK, url: 'ftp://example.com', embedded: true }],
				});

				const result = service.plan(board);

				expect(result.notes.map((note) => note.type)).toEqual([BoardImportNoteType.ELEMENT_LEFT_OUT]);
			});
		});

		describe('when texts have content that the source hides until a click', () => {
			const setup = () => {
				const toText = (html: string): IntermediateElement => {
					return { type: IntermediateElementType.TEXT, html };
				};
				const board = intermediateBoardFactory.build({
					sections: [
						{
							title: 'Section',
							cards: [
								{ title: 'First', elements: [toText('<details><p>Solution</p></details>')] },
								{ title: 'Second', elements: [toText('<p>Click <span hidden>Message</span></p>')] },
							],
						},
					],
				});
				const expectedTexts = ['<p>Solution</p>', '<p>Click Message</p>'];
				const expectedNotes: BoardImportNote[] = [{ type: BoardImportNoteType.HIDDEN_CONTENT_VISIBLE }];

				return { board, expectedTexts, expectedNotes };
			};

			it('should plan the content as visible text', () => {
				const { board, expectedTexts } = setup();

				const result = service.plan(board);

				const elements = result.columns[0].cards.flatMap((card) => card.elements);
				expect(elements).toEqual(
					expectedTexts.map((html) => {
						return { type: PlannedElementType.TEXT, html };
					})
				);
			});

			it('should write one note for the board and no note that formatting is lost', () => {
				const { board, expectedNotes } = setup();

				const result = service.plan(board);

				expect(result.notes).toEqual(expectedNotes);
			});
		});

		describe('when cards have QR codes', () => {
			const setup = () => {
				const toQrCode = (content: string): IntermediateElement => {
					return { type: IntermediateElementType.QR_CODE, content };
				};
				const board = intermediateBoardFactory.build({
					sections: [
						{
							title: 'Section',
							cards: [
								{ title: 'Address', elements: [toQrCode(' https://example.com/page ')] },
								{ title: 'Mail', elements: [toQrCode('mailto:teacher@example.com')] },
								{ title: 'Text', elements: [toQrCode('Word & <b>')] },
								{ title: 'Word that looks like a host', elements: [toQrCode('example')] },
								{ title: 'Empty', elements: [toQrCode('  ')] },
							],
						},
					],
				});
				const expectedElements = [
					{ type: PlannedElementType.LINK, url: 'https://example.com/page' },
					{ type: PlannedElementType.LINK, url: 'mailto:teacher@example.com' },
					{ type: PlannedElementType.TEXT, html: '<p>Word &amp; &lt;b&gt;</p>' },
					{ type: PlannedElementType.TEXT, html: '<p>example</p>' },
				];
				const expectedNotes = ['Address', 'Mail', 'Text', 'Word that looks like a host'].map(
					(cardTitle): BoardImportNote => {
						return { type: BoardImportNoteType.QR_CODE_SIMPLIFIED, sectionTitle: 'Section', cardTitle };
					}
				);

				return { board, expectedElements, expectedNotes };
			};

			it('should plan a link for an address and a text for other content', () => {
				const { board, expectedElements } = setup();

				const result = service.plan(board);

				const elements = result.columns[0].cards.flatMap((card) => card.elements);
				expect(elements).toEqual(expectedElements);
			});

			it('should write a note with the place for each QR code that has content', () => {
				const { board, expectedNotes } = setup();

				const result = service.plan(board);

				expect(result.notes).toEqual(expectedNotes);
			});
		});

		describe('when texts have links to other cards of the source and media', () => {
			const setup = () => {
				const toText = (html: string): IntermediateElement => {
					return { type: IntermediateElementType.TEXT, html };
				};
				const reference = toText('<p>See <a href="#box">the box</a></p>');
				const image = toText('<p>Image <img src="https://example.org/a.png"></p>');
				const board = intermediateBoardFactory.build({
					sections: [
						{
							title: 'Section',
							cards: [
								{
									title: 'First',
									elements: [
										reference,
										image,
										{ type: IntermediateElementType.LINK, url: 'ftp://example.com' },
										reference,
										image,
									],
								},
								{ title: 'Second', elements: [toText('<p>Page</p><iframe src="https://example.org"></iframe>')] },
							],
						},
					],
				});
				const first = { sectionTitle: 'Section', cardTitle: 'First' };
				const expectedNotes: BoardImportNote[] = [
					{ type: BoardImportNoteType.CARD_REFERENCE_SIMPLIFIED, ...first },
					{ type: BoardImportNoteType.TEXT_MEDIA_LEFT_OUT, ...first },
					{ type: BoardImportNoteType.ELEMENT_LEFT_OUT, ...first, elementType: IntermediateElementType.LINK },
					{ type: BoardImportNoteType.TEXT_MEDIA_LEFT_OUT, sectionTitle: 'Section', cardTitle: 'Second' },
				];

				return { board, expectedNotes };
			};

			it('should keep the text without the link and without the media', () => {
				const { board } = setup();

				const result = service.plan(board);

				expect(result.columns[0].cards[0].elements.slice(0, 2)).toEqual([
					{ type: PlannedElementType.TEXT, html: '<p>See the box</p>' },
					{ type: PlannedElementType.TEXT, html: '<p>Image </p>' },
				]);
			});

			it('should write one note of each type for a card, and no note that formatting is lost', () => {
				const { board, expectedNotes } = setup();

				const result = service.plan(board);

				expect(result.notes).toEqual(expectedNotes);
			});
		});

		describe('when cards have comments and reactions', () => {
			it('should write one note for the comments and one note for the reactions of the board', () => {
				const board = intermediateBoardFactory.build({
					sections: [
						{
							title: 'Section',
							cards: [
								{ title: 'First', hasComments: true, hasReactions: true, elements: [] },
								{ title: 'Second', hasComments: true, elements: [] },
							],
						},
						{ title: 'Other section', cards: [{ title: 'Third', hasReactions: true, elements: [] }] },
					],
				});

				const result = service.plan(board);

				expect(result.notes).toEqual([
					{ type: BoardImportNoteType.COMMENTS_LEFT_OUT },
					{ type: BoardImportNoteType.REACTIONS_LEFT_OUT },
				]);
			});

			it('should write only the note for what the board has', () => {
				const board = intermediateBoardFactory.build({
					sections: [{ title: 'Section', cards: [{ title: 'Card', hasReactions: true, elements: [] }] }],
				});

				const result = service.plan(board);

				expect(result.notes).toEqual([{ type: BoardImportNoteType.REACTIONS_LEFT_OUT }]);
			});
		});

		describe('when a card has a light colour of low opacity on a section of another colour', () => {
			const setup = () => {
				const board = intermediateBoardFactory.build({
					sections: [
						{ title: 'Orange', color: '#ea580c', cards: [{ title: 'Green', color: '#2ecc4024', elements: [] }] },
					],
				});
				const expectedColor = PlannedCardColor.GREEN;

				return { board, expectedColor };
			};

			it('should give the card the card colour of its own colour', () => {
				const { board, expectedColor } = setup();

				const result = service.plan(board);

				expect(result.columns[0].cards[0].color).toBe(expectedColor);
			});
		});

		describe('when the board has one, more or no sections', () => {
			const setup = () => {
				const section = { title: 'Section', cards: [] };
				const boardWithOneSection = intermediateBoardFactory.build({ sections: [section] });
				const boardWithTwoSections = intermediateBoardFactory.build({ sections: [section, section] });
				const boardWithoutSections = intermediateBoardFactory.build({ sections: [] });

				return { boardWithOneSection, boardWithTwoSections, boardWithoutSections };
			};

			it('should plan a single-column board for one section', () => {
				const { boardWithOneSection } = setup();

				const result = service.plan(boardWithOneSection);

				expect(result.layout).toBe(PlannedBoardLayout.LIST);
			});

			it('should plan a multi-column board for more sections', () => {
				const { boardWithTwoSections } = setup();

				const result = service.plan(boardWithTwoSections);

				expect(result.layout).toBe(PlannedBoardLayout.COLUMNS);
			});

			it('should plan a multi-column board for no sections', () => {
				const { boardWithoutSections } = setup();

				const result = service.plan(boardWithoutSections);

				expect(result.layout).toBe(PlannedBoardLayout.COLUMNS);
			});
		});

		describe('when the board has annotations', () => {
			it('should write the note for the connections once', () => {
				const board = intermediateBoardFactory.build({
					annotations: [{ type: IntermediateAnnotationType.ARROW }, { type: IntermediateAnnotationType.LABEL }],
				});

				const result = service.plan(board);

				expect(result.notes).toEqual([{ type: BoardImportNoteType.CONNECTIONS_LEFT_OUT }]);
			});
		});

		describe('when the board has connections and annotations', () => {
			it('should write one note for the two', () => {
				const board = intermediateBoardFactory.build({
					connections: [{ from: { sectionIndex: 0, cardIndex: 0 }, to: { sectionIndex: 0, cardIndex: 0 } }],
					annotations: [{ type: IntermediateAnnotationType.ARROW }],
				});

				const result = service.plan(board);

				expect(result.notes).toEqual([{ type: BoardImportNoteType.CONNECTIONS_LEFT_OUT }]);
			});
		});

		describe('when the board has an empty list of annotations', () => {
			it('should write no note', () => {
				const board = intermediateBoardFactory.build({ annotations: [] });

				const result = service.plan(board);

				expect(result.notes).toEqual([]);
			});
		});

		describe('when the layout of the source is not known', () => {
			it('should write a note', () => {
				const board = intermediateBoardFactory.build({ layoutNotKnown: true });

				const result = service.plan(board);

				expect(result.notes).toEqual([{ type: BoardImportNoteType.SOURCE_LAYOUT_NOT_KNOWN }]);
			});
		});

		describe('when cards have a free position and connections', () => {
			const setup = () => {
				const html = '<p>Text</p>';
				const board = intermediateBoardFactory.build({
					connections: [
						{ from: { sectionIndex: 0, cardIndex: 0 }, to: { sectionIndex: 0, cardIndex: 1 }, label: 'Label' },
						{ from: { sectionIndex: 0, cardIndex: 1 }, to: { sectionIndex: 0, cardIndex: 0 } },
					],
					sections: [
						{
							title: 'Section',
							cards: [
								{
									title: 'First',
									position: { top: 10, left: 20, width: 250, height: 70 },
									elements: [{ type: IntermediateElementType.TEXT, html }],
								},
								{ title: 'Second', position: { top: 300, left: 0 }, elements: [] },
							],
						},
					],
				});
				const expectedCards: PlannedCard[] = [
					{ title: 'First', elements: [{ type: PlannedElementType.TEXT, html }] },
					{ title: 'Second', elements: [] },
				];
				const expectedNotes: BoardImportNote[] = [
					{ type: BoardImportNoteType.FREE_ARRANGEMENT_LEFT_OUT },
					{ type: BoardImportNoteType.CONNECTIONS_LEFT_OUT },
				];

				return { board, expectedCards, expectedNotes };
			};

			it('should plan the cards without the position and the connections', () => {
				const { board, expectedCards } = setup();

				const result = service.plan(board);

				expect(result.columns[0].cards).toEqual(expectedCards);
			});

			it('should write one note for the arrangement and one note for the connections', () => {
				const { board, expectedNotes } = setup();

				const result = service.plan(board);

				expect(result.notes).toEqual(expectedNotes);
			});
		});

		describe('when cards have a free position and the board has no connections', () => {
			const setup = () => {
				const board = intermediateBoardFactory.build({
					connections: [],
					sections: [{ title: 'Section', cards: [{ title: 'Card', position: { top: 0, left: 0 }, elements: [] }] }],
				});
				const expectedNotes: BoardImportNote[] = [{ type: BoardImportNoteType.FREE_ARRANGEMENT_LEFT_OUT }];

				return { board, expectedNotes };
			};

			it('should write only the note for the arrangement', () => {
				const { board, expectedNotes } = setup();

				const result = service.plan(board);

				expect(result.notes).toEqual(expectedNotes);
			});
		});

		describe('when cards have coordinates', () => {
			const toVisibleText = (card: PlannedCard): string => {
				const html = card.elements.map((element) => (element.type === PlannedElementType.TEXT ? element.html : ''));
				const visibleText = sanitizeRichText(html.join(''));

				return visibleText;
			};

			describe('when the coordinates are places on the world', () => {
				const setup = () => {
					const html = '<p>Text</p>';
					const board = intermediateBoardFactory.build({
						sections: [
							{
								title: 'Map',
								cards: [
									{
										title: 'Card with coordinates',
										coordinates: { latitude: 51.5007, longitude: -0.1246 },
										elements: [{ type: IntermediateElementType.TEXT, html }],
									},
									{ title: '', coordinates: { latitude: -33.856784, longitude: 151.215297 }, elements: [] },
									{ title: 'Card without coordinates', elements: [{ type: IntermediateElementType.TEXT, html }] },
								],
							},
						],
					});
					const toCoordinatesHtml = (latitude: string, longitude: string): string => {
						const url = `https://www.openstreetmap.org/?mlat=${latitude}&amp;mlon=${longitude}#map=16/${latitude}/${longitude}`;

						return `<p>📍 <a href="${url}" target="_blank" rel="noopener noreferrer">${latitude}, ${longitude}</a></p>`;
					};
					const firstCoordinatesHtml = toCoordinatesHtml('51.5007', '-0.1246');
					const expectedCards: PlannedCard[] = [
						{
							title: 'Card with coordinates',
							elements: [
								{ type: PlannedElementType.TEXT, html: firstCoordinatesHtml },
								{ type: PlannedElementType.TEXT, html },
							],
						},
						{
							title: '',
							elements: [{ type: PlannedElementType.TEXT, html: toCoordinatesHtml('-33.85678', '151.2153') }],
						},
						{ title: 'Card without coordinates', elements: [{ type: PlannedElementType.TEXT, html }] },
					];
					const expectedNotes: BoardImportNote[] = [{ type: BoardImportNoteType.MAP_VIEW_LEFT_OUT }];
					const expectedVisibleText = '📍 -33.85678, 151.2153';

					return { board, expectedCards, expectedNotes, firstCoordinatesHtml, expectedVisibleText };
				};

				it('should plan the coordinates as the first text element of a card that has them', () => {
					const { board, expectedCards } = setup();

					const result = service.plan(board);

					expect(result.columns[0].cards).toEqual(expectedCards);
				});

				it('should write one note for the board', () => {
					const { board, expectedNotes } = setup();

					const result = service.plan(board);

					expect(result.notes).toEqual(expectedNotes);
				});

				it('should show only the pin and the coordinates', () => {
					const { board, expectedVisibleText } = setup();

					const result = service.plan(board);

					expect(toVisibleText(result.columns[0].cards[1])).toBe(expectedVisibleText);
				});

				it('should write a text that the board API keeps as it is', () => {
					const { firstCoordinatesHtml } = setup();

					const result = sanitizeRichText(firstCoordinatesHtml, InputFormat.RICH_TEXT_CK5);

					expect(result).toBe(firstCoordinatesHtml);
				});
			});

			describe('when a coordinate rounds to zero', () => {
				const setup = () => {
					const board = intermediateBoardFactory.build({
						sections: [
							{
								title: 'Section',
								cards: [{ title: 'Card', coordinates: { latitude: 0, longitude: -0.00000001 }, elements: [] }],
							},
						],
					});
					const expectedVisibleText = '📍 0, 0';

					return { board, expectedVisibleText };
				};

				it('should plan the coordinate as 0', () => {
					const { board, expectedVisibleText } = setup();

					const result = service.plan(board);

					expect(toVisibleText(result.columns[0].cards[0])).toBe(expectedVisibleText);
				});
			});

			describe('when the coordinates are not a place on the world', () => {
				const setup = () => {
					const toCard = (title: string, latitude: number, longitude: number): IntermediateCard => {
						return { title, coordinates: { latitude, longitude }, elements: [] };
					};
					const board = intermediateBoardFactory.build({
						sections: [
							{
								title: 'Section',
								cards: [
									toCard('Latitude that is too high', 90.1, 0),
									toCard('Longitude that is too low', 0, -180.1),
									toCard('Latitude that is no number', Number.NaN, 0),
									toCard('Longitude that is not finite', 0, Number.NEGATIVE_INFINITY),
								],
							},
						],
					});
					const expectedCards: PlannedCard[] = board.sections[0].cards.map(({ title }) => {
						return { title, elements: [] };
					});

					return { board, expectedCards };
				};

				it('should plan the cards without the coordinates', () => {
					const { board, expectedCards } = setup();

					const result = service.plan(board);

					expect(result.columns[0].cards).toEqual(expectedCards);
				});

				it('should write no note', () => {
					const { board } = setup();

					const result = service.plan(board);

					expect(result.notes).toEqual([]);
				});
			});
		});

		describe('when the title is too long and the board has a description and other elements', () => {
			const setup = () => {
				const board = intermediateBoardFactory.build({
					title: 'a'.repeat(BOARD_TITLE_MAX_LENGTH + 1),
					description: 'Description',
					sections: [
						{
							title: 'Section',
							cards: [{ title: 'Card', elements: [{ type: IntermediateElementType.FILE, name: 'file.pdf' }] }],
						},
					],
				});
				const expectedTypes = [
					BoardImportNoteType.BOARD_TITLE_SHORTENED,
					BoardImportNoteType.BOARD_DESCRIPTION_LEFT_OUT,
					BoardImportNoteType.ELEMENT_LEFT_OUT,
				];

				return { board, expectedTypes };
			};

			it('should write the notes of the board before the notes of the cards', () => {
				const { board, expectedTypes } = setup();

				const result = service.plan(board);

				expect(result.notes.map((note) => note.type)).toEqual(expectedTypes);
			});
		});
	});
});
