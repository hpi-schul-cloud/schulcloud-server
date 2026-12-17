import { sanitizeRichText } from '@shared/controller/transformer';
import { InputFormat } from '@shared/domain/types';
import { intermediateBoardFactory } from '../../testing';
import {
	BOARD_PLAN_VERSION,
	type BoardImportNote,
	BoardImportNoteType,
	type BoardPlan,
	IntermediateAnnotationType,
	type IntermediateBoard,
	type IntermediateCard,
	type IntermediateElement,
	IntermediateElementType,
	IntermediateSectionWidth,
	INTERMEDIATE_CARD_REFERENCE_ATTRIBUTE,
	PlannedBoardLayout,
	type PlannedCard,
	PlannedCardColor,
	type PlannedColumn,
	type PlannedElement,
	PlannedElementType,
} from '../type';
import {
	BOARD_TITLE_FALLBACK,
	BOARD_TITLE_MAX_LENGTH,
	BoardImportPlannerService,
} from './board-import-planner.service';

describe(BoardImportPlannerService.name, () => {
	const service = new BoardImportPlannerService();

	const sectionTitle = 'Section';
	const cardTitle = 'Card';
	const place = { sectionTitle, cardTitle };

	const buildBoardWithCard = (card: Partial<IntermediateCard>, sectionColor?: string): IntermediateBoard => {
		const board = intermediateBoardFactory.build({
			sections: [
				{
					title: sectionTitle,
					...(sectionColor !== undefined && { color: sectionColor }),
					cards: [{ title: cardTitle, elements: [], ...card }],
				},
			],
		});

		return board;
	};

	const buildBoardWithElements = (elements: IntermediateElement[]): IntermediateBoard => {
		const board = buildBoardWithCard({ elements });

		return board;
	};

	const toColumns = (elements: PlannedElement[]): PlannedColumn[] => {
		const columns = [{ title: sectionTitle, cards: [{ title: cardTitle, elements }] }];

		return columns;
	};

	const toText = (html: string): IntermediateElement => {
		return { type: IntermediateElementType.TEXT, html };
	};

	const toPlannedText = (html: string): PlannedElement => {
		return { type: PlannedElementType.TEXT, html };
	};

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
								{ title: 'Card 1', elements: [toText(html)] },
								{ title: 'Card 2', elements: [] },
							],
						},
						{ title: 'Second', cards: [{ title: '', elements: [toText(html)] }] },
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
								{ title: 'Card 1', elements: [toPlannedText(html)] },
								{ title: 'Card 2', elements: [] },
							],
						},
						{ title: 'Second', cards: [{ title: '', elements: [toPlannedText(html)] }] },
					],
					notes: [],
				};

				return { board, expectedPlan };
			};

			it('should plan one column for each section and one card for each card, in the order of the source, without notes', () => {
				const { board, expectedPlan } = setup();

				const result = service.plan(board);

				expect(result).toEqual(expectedPlan);
			});
		});

		describe('when the board has a title', () => {
			const maxTitle = 'a'.repeat(BOARD_TITLE_MAX_LENGTH);
			const maxEmojiTitle = '😀'.repeat(BOARD_TITLE_MAX_LENGTH);
			const longHtml = `<span style="${'color: red; '.repeat(BOARD_TITLE_MAX_LENGTH)}">Mathe 5a</span>`;
			const shortened: BoardImportNote[] = [{ type: BoardImportNoteType.BOARD_TITLE_SHORTENED }];
			const replaced: BoardImportNote[] = [{ type: BoardImportNoteType.BOARD_TITLE_REPLACED }];

			const setup = (title: string) => {
				const board = intermediateBoardFactory.build({ title });

				return { board };
			};

			it.each<[string, string, string, BoardImportNote[]]>([
				['keep a title of the maximum length', maxTitle, maxTitle, []],
				['shorten a title that is too long', `${maxTitle}b`, maxTitle, shortened],
				[
					'count a character of two UTF-16 code units once and keep it whole',
					`${maxEmojiTitle}😀`,
					maxEmojiTitle,
					shortened,
				],
				['use the fallback title for an empty title', '', BOARD_TITLE_FALLBACK, []],
				['use the fallback title for a title of white space', ' \n ', BOARD_TITLE_FALLBACK, []],
				['use the fallback title for a title that is a tag', '<Mathe>', BOARD_TITLE_FALLBACK, replaced],
				['use the fallback title for a title that is an encoded tag', '&lt;Mathe&gt;', BOARD_TITLE_FALLBACK, replaced],
				['use the text of a title with HTML', '<b>Mathe</b> &amp; Physik', 'Mathe & Physik', []],
				['keep the text of a title with more HTML than the maximum length', longHtml, 'Mathe 5a', []],
			])('should %s', (_name, sourceTitle, expectedTitle, expectedNotes) => {
				const { board } = setup(sourceTitle);

				const { title, notes } = service.plan(board);

				expect({ title, notes }).toEqual({ title: expectedTitle, notes: expectedNotes });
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
				const expected = { columns: [{ title, cards: [{ title, elements: [] }] }], notes: [] };

				return { board, expected };
			};

			it('should keep the titles', () => {
				const { board, expected } = setup();

				const { columns, notes } = service.plan(board);

				expect({ columns, notes }).toEqual(expected);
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
				const expectedColumns: PlannedColumn[] = [
					{
						title: 'Section',
						cards: [
							{ title: 'Card', elements: [] },
							{ title: 'Card without label', elements: [] },
						],
					},
					{ title: 'Section without description', cards: [] },
				];
				const expectedNotes: BoardImportNote[] = [
					{ type: BoardImportNoteType.SECTION_DESCRIPTION_LEFT_OUT, sectionTitle: 'Section' },
					{ type: BoardImportNoteType.CARD_LABEL_LEFT_OUT, sectionTitle: 'Section', cardTitle: 'Card' },
				];

				return { board, expected: { columns: expectedColumns, notes: expectedNotes } };
			};

			it('should write a note for the description and for the label and not put them into the plan', () => {
				const { board, expected } = setup();

				const { columns, notes } = service.plan(board);

				expect({ columns, notes }).toStrictEqual(expected);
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
				const expectedColumns: PlannedColumn[] = board.sections.map((section) => {
					return {
						title: section.title,
						cards: section.cards.map((card) => {
							return { title: card.title, elements: [] };
						}),
					};
				});
				const type = BoardImportNoteType.ACCESS_RESTRICTION_LEFT_OUT;
				const hiddenSection = { type, sectionTitle: 'Hidden section' };
				const expectedNotes: BoardImportNote[] = [
					hiddenSection,
					{ ...hiddenSection, cardTitle: 'Hidden card' },
					{ ...hiddenSection, cardTitle: 'Card with hidden content' },
					{ ...hiddenSection, cardTitle: 'Protected card' },
					{ ...hiddenSection, cardTitle: 'Card shown from a date' },
					{ ...hiddenSection, cardTitle: 'Card shown until a date' },
					{ type, sectionTitle: 'Section shown from a date' },
					{ type, sectionTitle: 'Section shown until a date' },
				];

				return { board, expected: { columns: expectedColumns, notes: expectedNotes } };
			};

			it('should plan them as all others and write a note for each of them', () => {
				const { board, expected } = setup();

				const { columns, notes } = service.plan(board);

				expect({ columns, notes }).toEqual(expected);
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
				const expectedColumns: PlannedColumn[] = [
					{ title: 'First', cards: [{ title: 'Card', elements: [] }] },
					{ title: 'Second', cards: [] },
					{ title: 'Third', cards: [] },
				];

				return { board, expected: { columns: expectedColumns, notes: [] } };
			};

			it('should leave out the empty cards, keep the empty sections and write no notes', () => {
				const { board, expected } = setup();

				const { columns, notes } = service.plan(board);

				expect({ columns, notes }).toEqual(expected);
			});
		});

		describe('when cards have a video conference', () => {
			const setup = () => {
				const html = '<p>Text</p>';
				const title = 'Card';
				const titleWithHtml = 'Tom &amp; <b>Jerry</b>';
				const videoConference: IntermediateElement = { type: IntermediateElementType.VIDEO_CONFERENCE };
				const board = intermediateBoardFactory.build({
					sections: [
						{
							title: 'Section',
							cards: [
								{ title, elements: [videoConference, toText(html)] },
								{ title: '', elements: [videoConference] },
								{ title: titleWithHtml, elements: [videoConference] },
							],
						},
					],
				});
				const type = PlannedElementType.VIDEO_CONFERENCE;
				const expectedCards: PlannedCard[] = [
					{ title, elements: [{ type, title }, toPlannedText(html)] },
					{ title: '', elements: [{ type, title: '' }] },
					{ title: titleWithHtml, elements: [{ type, title: 'Tom & Jerry' }] },
				];

				return { board, expected: { columns: [{ title: 'Section', cards: expectedCards }], notes: [] } };
			};

			it('should plan a video conference element at the position of the source, with the title that the board shows for the card', () => {
				const { board, expected } = setup();

				const { columns, notes } = service.plan(board);

				expect({ columns, notes }).toEqual(expected);
			});
		});

		describe('when two cards have a text each', () => {
			const setup = (html: string, plannedText: PlannedElement[]) => {
				const board = intermediateBoardFactory.build({
					sections: [
						{
							title: sectionTitle,
							cards: [
								{ title: 'First', elements: [toText(html)] },
								{ title: 'Second', elements: [toText(html)] },
							],
						},
					],
				});
				const expectedCards: PlannedCard[] = [
					{ title: 'First', elements: plannedText },
					{ title: 'Second', elements: plannedText },
				];
				const expectedColumns: PlannedColumn[] = [{ title: sectionTitle, cards: expectedCards }];

				return { board, expectedColumns };
			};

			it.each<[string, string, PlannedElement[], BoardImportNote[]]>([
				[
					'plan the converted texts with one note for a format that the text element does not know',
					'<div style="text-align:center">Centre</div>',
					[toPlannedText('<p>Centre</p>')],
					[{ type: BoardImportNoteType.TEXT_FORMATTING_LOST }],
				],
				[
					'plan visible texts with one note for content that the source hides until a click',
					'<details><p>Solution</p></details>',
					[toPlannedText('<p>Solution</p>')],
					[{ type: BoardImportNoteType.HIDDEN_CONTENT_VISIBLE }],
				],
				['plan no text element for texts without content after the conversion', '<div><br></div>', [], []],
			])('should %s', (_name, html, plannedText, expectedNotes) => {
				const { board, expectedColumns } = setup(html, plannedText);

				const { columns, notes } = service.plan(board);

				expect({ columns, notes }).toEqual({ columns: expectedColumns, notes: expectedNotes });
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
										toText(html),
										{ type: IntermediateElementType.FILE, name: 'file.pdf' },
										{ type: IntermediateElementType.NOT_SUPPORTED, kind: 'contact' },
									],
								},
								{ title: '', elements: [{ type: IntermediateElementType.FILE, name: 'file.pdf' }] },
							],
						},
					],
				});
				const type = BoardImportNoteType.ELEMENT_LEFT_OUT;
				const expectedNotes: BoardImportNote[] = [
					{ type, ...place, elementType: IntermediateElementType.FILE },
					{ type, ...place, elementType: IntermediateElementType.NOT_SUPPORTED, elementKind: 'contact' },
					{ type, sectionTitle: 'Section', cardTitle: '', elementType: IntermediateElementType.FILE },
				];

				return { board, expected: { columns: toColumns([toPlannedText(html)]), notes: expectedNotes } };
			};

			it('should plan only the other elements, leave out a card that has nothing left and write a note with the place for each element', () => {
				const { board, expected } = setup();

				const { columns, notes } = service.plan(board);

				expect({ columns, notes }).toEqual(expected);
			});
		});

		describe('when a card has files', () => {
			const setup = () => {
				const url = 'https://files.source.example/attachments/1';
				const h5pUrl = 'https://files.source.example/h5p/exercise.H5P?signature=1';
				const fileType = IntermediateElementType.FILE;
				const board = buildBoardWithElements([
					{ type: fileType, name: 'photo.jpg', url, mimeType: 'image/jpeg', sizeInBytes: 1 },
					{ type: fileType, name: ' two\nlines.pdf ', url },
					{ type: fileType, name: 'bat.png', url, caption: ' A bat\nat night ', alternativeText: ' Bat ' },
					{ type: fileType, name: 'empty.png', url, caption: ' ', alternativeText: '' },
					{ type: fileType, name: 'no-address.pdf' },
					{ type: fileType, name: 'Exercise.h5p', url },
					{ type: fileType, name: 'Caption of the exercise', url: h5pUrl },
					{ type: fileType, name: 'h5p.pdf', url },
					{ type: fileType, name: 'Caption', url: 'h5p/exercise.h5p' },
				]);
				const type = PlannedElementType.FILE;
				const expectedElements: PlannedElement[] = [
					{ type, url, name: 'photo.jpg', mimeType: 'image/jpeg', sizeInBytes: 1 },
					{ type, url, name: 'two lines.pdf' },
					{ type, url, name: 'bat.png', caption: 'A bat at night', alternativeText: 'Bat' },
					{ type, url, name: 'empty.png' },
					{ type, url, name: 'Exercise.h5p', isH5p: true },
					{ type, url: h5pUrl, name: 'Caption of the exercise', isH5p: true },
					{ type, url, name: 'h5p.pdf' },
					{ type, url: 'h5p/exercise.h5p', name: 'Caption' },
				];
				const expectedNotes: BoardImportNote[] = [
					{ type: BoardImportNoteType.ELEMENT_LEFT_OUT, ...place, elementType: fileType },
				];

				return { board, expected: { columns: toColumns(expectedElements), notes: expectedNotes } };
			};

			it('should plan each file that has an address with the values of the source, mark H5P by the extension in the name or address, and write a note only for the file without an address', () => {
				const { board, expected } = setup();

				const { columns, notes } = service.plan(board);

				expect({ columns, notes }).toStrictEqual(expected);
			});
		});

		describe('when a card has a collaborative text', () => {
			const url = 'https://team.example.com/p/pad';
			const textUrl = 'https://team.example.com/p/pad/export/html';
			const unsafeUrl = 'javascript:alert(1)';
			const editor: PlannedElement = { type: PlannedElementType.COLLABORATIVE_TEXT_EDITOR };
			const simplified: BoardImportNote[] = [
				{
					type: BoardImportNoteType.ELEMENT_SIMPLIFIED,
					...place,
					elementType: IntermediateElementType.COLLABORATIVE_TEXT,
				},
			];

			const setup = (source: { url?: string; textUrl?: string }) => {
				const board = buildBoardWithElements([{ type: IntermediateElementType.COLLABORATIVE_TEXT, ...source }]);

				return { board };
			};

			it.each<[string, { url?: string; textUrl?: string }, PlannedElement[], BoardImportNote[]]>([
				[
					'only an editor with the two addresses and no note, for a text with a safe address and an address of its text',
					{ url, textUrl },
					[{ ...editor, source: { url, textUrl } }],
					[],
				],
				[
					'a link to the text in the source and an empty editor, for a text without an address of its text',
					{ url },
					[{ type: PlannedElementType.LINK, url }, editor],
					simplified,
				],
				['only an empty editor, for a text without addresses', {}, [editor], simplified],
				['only an empty editor, for a text with an address that is not safe', { url: unsafeUrl }, [editor], simplified],
				['only an empty editor, for a text with only an address of its text', { textUrl }, [editor], simplified],
				[
					'only an empty editor, for a text with an address that is not safe and an address of its text',
					{ url: unsafeUrl, textUrl },
					[editor],
					simplified,
				],
			])('should plan %s', (_name, source, expectedElements, expectedNotes) => {
				const { board } = setup(source);

				const { columns, notes } = service.plan(board);

				expect({ columns, notes }).toEqual({ columns: toColumns(expectedElements), notes: expectedNotes });
			});
		});

		describe('when a card has an element without a type in the model that has a text', () => {
			const setup = (html: string) => {
				const board = buildBoardWithElements([{ type: IntermediateElementType.NOT_SUPPORTED, kind: 'poll', html }]);
				const note = { ...place, elementType: IntermediateElementType.NOT_SUPPORTED, elementKind: 'poll' };

				return { board, note };
			};

			it('should plan the text and write a note that the element is simplified', () => {
				const html = '<ul><li>A</li><li>B</li></ul>';
				const { board, note } = setup(html);

				const { columns, notes } = service.plan(board);

				expect({ columns, notes }).toEqual({
					columns: toColumns([toPlannedText(html)]),
					notes: [{ type: BoardImportNoteType.ELEMENT_SIMPLIFIED, ...note }],
				});
			});

			it('should leave out the element when the text has no content after the conversion', () => {
				const { board, note } = setup('<script>alert(1)</script>');

				const { columns, notes } = service.plan(board);

				expect({ columns, notes }).toEqual({
					columns: toColumns([]),
					notes: [{ type: BoardImportNoteType.ELEMENT_LEFT_OUT, ...note }],
				});
			});
		});

		describe('when a card has places', () => {
			const setup = () => {
				const board = buildBoardWithElements([
					{ type: IntermediateElementType.LOCATION, name: ' Tom & Jerry\n<b>Park</b> ' },
					{ type: IntermediateElementType.LOCATION, name: ' ' },
				]);
				const expectedElements = [
					toPlannedText(
						'<p>📍 <a href="https://www.openstreetmap.org/search?query=Tom%20%26%20Jerry%20%3Cb%3EPark%3C%2Fb%3E" target="_blank" rel="noopener noreferrer">Tom &amp; Jerry &lt;b&gt;Park&lt;/b&gt;</a></p>'
					),
				];
				const note = { ...place, elementType: IntermediateElementType.LOCATION };
				const expectedNotes: BoardImportNote[] = [
					{ type: BoardImportNoteType.ELEMENT_SIMPLIFIED, ...note },
					{ type: BoardImportNoteType.ELEMENT_LEFT_OUT, ...note },
				];

				return { board, expected: { columns: toColumns(expectedElements), notes: expectedNotes } };
			};

			it('should plan a text with a map search link for a place that has a name, leave out the other place and write a note for each', () => {
				const { board, expected } = setup();

				const { columns, notes } = service.plan(board);

				expect({ columns, notes }).toStrictEqual(expected);
			});
		});

		describe('when a card has links', () => {
			const html = '<p>Text</p>';

			const setup = (urls: string[]) => {
				const links = urls.map((url): IntermediateElement => {
					return { type: IntermediateElementType.LINK, url };
				});
				const board = buildBoardWithElements([toText(html), ...links]);

				return { board };
			};

			describe('when the links have a permitted protocol', () => {
				it('should plan a link element at the position of the source and write no notes', () => {
					const { board } = setup([
						'https://example.com/page?a=1&b=2',
						'http://example.com',
						'mailto:teacher@example.com',
						' www.example.com/page ',
						'example.com/redirect?to=https://example.org',
						'//example.com/shared',
					]);
					const type = PlannedElementType.LINK;
					const expectedElements: PlannedElement[] = [
						toPlannedText(html),
						{ type, url: 'https://example.com/page?a=1&b=2' },
						{ type, url: 'http://example.com/' },
						{ type, url: 'mailto:teacher@example.com' },
						{ type, url: 'https://www.example.com/page' },
						{ type, url: 'https://example.com/redirect?to=https://example.org' },
						{ type, url: 'https://example.com/shared' },
					];

					const { columns, notes } = service.plan(board);

					expect({ columns, notes }).toEqual({ columns: toColumns(expectedElements), notes: [] });
				});
			});

			describe('when the links have another protocol or are not parseable', () => {
				it('should leave out the links and write a note with the place for each link', () => {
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
					const { board } = setup(urls);
					const expectedNotes = urls.map((): BoardImportNote => {
						return { type: BoardImportNoteType.ELEMENT_LEFT_OUT, ...place, elementType: IntermediateElementType.LINK };
					});

					const { columns, notes } = service.plan(board);

					expect({ columns, notes }).toEqual({ columns: toColumns([toPlannedText(html)]), notes: expectedNotes });
				});
			});
		});

		describe('when a section or a card has a colour', () => {
			const green = '#4caf50';
			const blue = '#2196f3';

			const setup = (cardColor: string | undefined, sectionColor: string | undefined, color?: PlannedCardColor) => {
				const board = buildBoardWithCard({ ...(cardColor !== undefined && { color: cardColor }) }, sectionColor);
				const expectedCard: PlannedCard = { title: cardTitle, elements: [], ...(color !== undefined && { color }) };
				const expectedNotes: BoardImportNote[] =
					color === undefined ? [] : [{ type: BoardImportNoteType.TEXT_FORMATTING_LOST }];
				const expected = { columns: [{ title: sectionTitle, cards: [expectedCard] }], notes: expectedNotes };

				return { board, expected };
			};

			it.each<[string, string | undefined, string | undefined, PlannedCardColor | undefined]>([
				['the card colour of its own colour to a card', blue, green, PlannedCardColor.BLUE],
				['the colour of its section to a card without colour', undefined, green, PlannedCardColor.GREEN],
				[
					'the colour of its section to a card with a colour that is not readable',
					'no colour',
					green,
					PlannedCardColor.GREEN,
				],
				['the colour of its section to a transparent card', 'transparent', green, PlannedCardColor.GREEN],
				['the card colour of its own colour to a card of low opacity', '#2ecc4024', '#ea580c', PlannedCardColor.GREEN],
				['no colour and no note to a card that is almost white', '#fafafa', green, undefined],
				[
					'no colour and no note to a card when the card and its section have no colour',
					undefined,
					undefined,
					undefined,
				],
			])('should give %s', (_name, cardColor, sectionColor, expectedColor) => {
				const { board, expected } = setup(cardColor, sectionColor, expectedColor);

				const { columns, notes } = service.plan(board);

				expect({ columns, notes }).toStrictEqual(expected);
			});

			it('should write one note for the board for two cards with a colour', () => {
				const board = intermediateBoardFactory.build({
					sections: [
						{
							title: sectionTitle,
							cards: [
								{ title: 'First', color: blue, elements: [] },
								{ title: 'Second', color: green, elements: [] },
							],
						},
					],
				});

				const { notes } = service.plan(board);

				expect(notes).toEqual([{ type: BoardImportNoteType.TEXT_FORMATTING_LOST }]);
			});
		});

		describe('when the source shows content in a way that the board does not have', () => {
			const setup = (card: Partial<IntermediateCard>) => {
				const board = buildBoardWithCard(card);
				const expectedNotes: BoardImportNote[] = [{ type: BoardImportNoteType.TEXT_FORMATTING_LOST }];

				return { board, expectedNotes };
			};

			it.each<[string, Partial<IntermediateCard>]>([
				['a collapsed card', { collapsed: true }],
				[
					'a text that the source reads aloud',
					{ elements: [{ type: IntermediateElementType.TEXT, html: '<p>a</p>', readAloud: true }] },
				],
				[
					'a link that the source shows as a page',
					{ elements: [{ type: IntermediateElementType.LINK, url: 'https://example.com', embedded: true }] },
				],
				[
					'more of them',
					{
						collapsed: true,
						color: '#2196f3',
						elements: [{ type: IntermediateElementType.TEXT, html: '<p><small>a</small></p>', readAloud: true }],
					},
				],
			])('should write one note for the board that formatting is lost for %s', (_name, card) => {
				const { board, expectedNotes } = setup(card);

				const result = service.plan(board);

				expect(result.notes).toEqual(expectedNotes);
			});

			it('should write no note for an embedded link that the board does not get', () => {
				const { board } = setup({
					elements: [{ type: IntermediateElementType.LINK, url: 'ftp://example.com', embedded: true }],
				});

				const result = service.plan(board);

				expect(result.notes.map((note) => note.type)).toEqual([BoardImportNoteType.ELEMENT_LEFT_OUT]);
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
								{ title: 'Address that is not valid', elements: [toQrCode('https://<link>')] },
								{ title: 'Empty', elements: [toQrCode('  ')] },
							],
						},
					],
				});
				const expectedCards: PlannedCard[] = [
					{ title: 'Address', elements: [{ type: PlannedElementType.LINK, url: 'https://example.com/page' }] },
					{ title: 'Mail', elements: [{ type: PlannedElementType.LINK, url: 'mailto:teacher@example.com' }] },
					{ title: 'Text', elements: [toPlannedText('<p>Word &amp; &lt;b&gt;</p>')] },
					{ title: 'Word that looks like a host', elements: [toPlannedText('<p>example</p>')] },
					{ title: 'Address that is not valid', elements: [toPlannedText('<p>https://&lt;link&gt;</p>')] },
					{ title: 'Empty', elements: [] },
				];
				const expectedNotes = expectedCards.slice(0, -1).map((card): BoardImportNote => {
					return { type: BoardImportNoteType.QR_CODE_SIMPLIFIED, sectionTitle: 'Section', cardTitle: card.title };
				});

				return { board, expected: { columns: [{ title: 'Section', cards: expectedCards }], notes: expectedNotes } };
			};

			it('should plan a link for an address and a text for other content, with a note for each QR code that has content', () => {
				const { board, expected } = setup();

				const { columns, notes } = service.plan(board);

				expect({ columns, notes }).toEqual(expected);
			});
		});

		describe('when texts have links to other cards of the source and media', () => {
			const setup = () => {
				const reference = toText(`<p>See <a href="#box" ${INTERMEDIATE_CARD_REFERENCE_ATTRIBUTE}>the box</a></p>`);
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
				const plannedReference = toPlannedText('<p>See the box</p>');
				const plannedImage = toPlannedText('<p>Image </p>');
				const expectedCards: PlannedCard[] = [
					{ title: 'First', elements: [plannedReference, plannedImage, plannedReference, plannedImage] },
					{ title: 'Second', elements: [toPlannedText('<p>Page</p>')] },
				];
				const first = { sectionTitle: 'Section', cardTitle: 'First' };
				const expectedNotes: BoardImportNote[] = [
					{ type: BoardImportNoteType.CARD_REFERENCE_SIMPLIFIED, ...first },
					{ type: BoardImportNoteType.TEXT_MEDIA_LEFT_OUT, ...first },
					{ type: BoardImportNoteType.ELEMENT_LEFT_OUT, ...first, elementType: IntermediateElementType.LINK },
					{ type: BoardImportNoteType.TEXT_MEDIA_LEFT_OUT, sectionTitle: 'Section', cardTitle: 'Second' },
				];

				return { board, expected: { columns: [{ title: 'Section', cards: expectedCards }], notes: expectedNotes } };
			};

			it('should keep the text without the link and the media and write one note of each type for a card', () => {
				const { board, expected } = setup();

				const { columns, notes } = service.plan(board);

				expect({ columns, notes }).toEqual(expected);
			});
		});

		describe('when the board has one, more or no sections', () => {
			const setup = (sectionCount: number) => {
				const sections = Array.from({ length: sectionCount }, () => {
					return { title: 'Section', cards: [] };
				});
				const board = intermediateBoardFactory.build({ sections });

				return { board };
			};

			it.each([
				['a single-column board for one section', 1, PlannedBoardLayout.LIST],
				['a multi-column board for more sections', 2, PlannedBoardLayout.COLUMNS],
				['a multi-column board for no sections', 0, PlannedBoardLayout.COLUMNS],
			])('should plan %s', (_name, sectionCount, expectedLayout) => {
				const { board } = setup(sectionCount);

				const result = service.plan(board);

				expect(result.layout).toBe(expectedLayout);
			});
		});

		describe('when the board has an arrangement that the board cannot show', () => {
			const arrow = { type: IntermediateAnnotationType.ARROW };
			const connection = { from: { sectionIndex: 0, cardIndex: 0 }, to: { sectionIndex: 0, cardIndex: 0 } };
			const freeSections = [
				{ title: 'Section', cards: [{ title: 'Card', position: { top: 0, left: 0 }, elements: [] }] },
			];

			const setup = (props: Partial<IntermediateBoard>) => {
				const board = intermediateBoardFactory.build(props);

				return { board };
			};

			it.each<[string, Partial<IntermediateBoard>, BoardImportNoteType[]]>([
				[
					'the note for the connections once for annotations',
					{ annotations: [arrow, { type: IntermediateAnnotationType.LABEL }] },
					[BoardImportNoteType.CONNECTIONS_LEFT_OUT],
				],
				[
					'one note for connections and annotations',
					{ connections: [connection], annotations: [arrow] },
					[BoardImportNoteType.CONNECTIONS_LEFT_OUT],
				],
				['no note for empty lists of connections and annotations', { connections: [], annotations: [] }, []],
				[
					'a note for a layout of the source that is not known',
					{ layoutNotKnown: true },
					[BoardImportNoteType.SOURCE_LAYOUT_NOT_KNOWN],
				],
				[
					'only the note for the arrangement for cards with a free position',
					{ connections: [], sections: freeSections },
					[BoardImportNoteType.FREE_ARRANGEMENT_LEFT_OUT],
				],
			])('should write %s', (_name, props, expectedTypes) => {
				const { board } = setup(props);
				const expectedNotes = expectedTypes.map((type): BoardImportNote => {
					return { type };
				});

				const result = service.plan(board);

				expect(result.notes).toEqual(expectedNotes);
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
								{ title: 'First', position: { top: 10, left: 20, width: 250, height: 70 }, elements: [toText(html)] },
								{ title: 'Second', position: { top: 300, left: 0 }, elements: [] },
							],
						},
					],
				});
				const expectedCards: PlannedCard[] = [
					{ title: 'First', elements: [toPlannedText(html)] },
					{ title: 'Second', elements: [] },
				];
				const expectedNotes: BoardImportNote[] = [
					{ type: BoardImportNoteType.FREE_ARRANGEMENT_LEFT_OUT },
					{ type: BoardImportNoteType.CONNECTIONS_LEFT_OUT },
				];

				return { board, expected: { columns: [{ title: 'Section', cards: expectedCards }], notes: expectedNotes } };
			};

			it('should plan the cards without the position and the connections, with one note for each of the two', () => {
				const { board, expected } = setup();

				const { columns, notes } = service.plan(board);

				expect({ columns, notes }).toStrictEqual(expected);
			});
		});

		describe('when cards have coordinates', () => {
			const toCoordinatesHtml = (latitude: string, longitude: string): string => {
				const url = `https://www.openstreetmap.org/?mlat=${latitude}&amp;mlon=${longitude}#map=16/${latitude}/${longitude}`;

				return `<p>📍 <a href="${url}" target="_blank" rel="noopener noreferrer">${latitude}, ${longitude}</a></p>`;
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
										elements: [toText(html)],
									},
									{ title: '', coordinates: { latitude: -33.856784, longitude: 151.215297 }, elements: [] },
									{ title: 'Card without coordinates', elements: [toText(html)] },
									{
										title: 'Card with a coordinate that rounds to zero',
										coordinates: { latitude: 0, longitude: -0.00000001 },
										elements: [],
									},
								],
							},
						],
					});
					const firstCoordinatesHtml = toCoordinatesHtml('51.5007', '-0.1246');
					const expectedCards: PlannedCard[] = [
						{ title: 'Card with coordinates', elements: [toPlannedText(firstCoordinatesHtml), toPlannedText(html)] },
						{ title: '', elements: [toPlannedText(toCoordinatesHtml('-33.85678', '151.2153'))] },
						{ title: 'Card without coordinates', elements: [toPlannedText(html)] },
						{
							title: 'Card with a coordinate that rounds to zero',
							elements: [toPlannedText(toCoordinatesHtml('0', '0'))],
						},
					];
					const expectedNotes: BoardImportNote[] = [{ type: BoardImportNoteType.MAP_VIEW_LEFT_OUT }];
					const expected = { columns: [{ title: 'Map', cards: expectedCards }], notes: expectedNotes };

					return { board, expected, firstCoordinatesHtml };
				};

				it('should plan the rounded coordinates as the first text element of a card that has them and write one note for the board', () => {
					const { board, expected } = setup();

					const { columns, notes } = service.plan(board);

					expect({ columns, notes }).toEqual(expected);
				});

				it('should write a text that the board API keeps as it is', () => {
					const { firstCoordinatesHtml } = setup();

					const result = sanitizeRichText(firstCoordinatesHtml, InputFormat.RICH_TEXT_CK5);

					expect(result).toBe(firstCoordinatesHtml);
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

					return { board, expected: { columns: [{ title: 'Section', cards: expectedCards }], notes: [] } };
				};

				it('should plan the cards without the coordinates and write no note', () => {
					const { board, expected } = setup();

					const { columns, notes } = service.plan(board);

					expect({ columns, notes }).toEqual(expected);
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
