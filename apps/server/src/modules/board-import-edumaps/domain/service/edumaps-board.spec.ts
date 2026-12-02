import {
	BoardImportJobLogReason,
	BoardImportJobRejectedError,
	type BoardImportSource,
	type IntermediateBoard,
	type IntermediateCard,
	IntermediateElementType,
	IntermediateSectionWidth,
} from '@modules/board-import';
import { BOARD_IMPORT_EDUMAPS_SOURCE_TYPE } from '../../board-import-edumaps.constants';
import { readEdumapsFixture } from '../../testing';
import { mapEdumapsExport } from './edumaps-board';
import { type EdumapsExport, isEdumapsExportError, parseEdumapsExport } from './edumaps-export';

describe('mapEdumapsExport', () => {
	const source: BoardImportSource = { type: BOARD_IMPORT_EDUMAPS_SOURCE_TYPE, content: 'content of the file' };

	const parseExport = (json: unknown): EdumapsExport => {
		const content = typeof json === 'string' ? json : JSON.stringify(json);
		const edumapsExport = parseEdumapsExport(content);
		if (isEdumapsExportError(edumapsExport)) {
			throw new Error('The content is not an export');
		}

		return edumapsExport;
	};

	const buildExport = (mapdata: Record<string, unknown>, paths?: unknown): EdumapsExport => {
		const edumapsExport = parseExport({ formatversion: 2, mapdata: { title: 'Map', ...mapdata }, paths });

		return edumapsExport;
	};

	const mapBoxes = (...boxes: unknown[]): IntermediateCard[] => {
		const board = mapEdumapsExport(buildExport({}, [{ title: 'Column', boxes }]), source);
		const { cards } = board.sections[0];

		return cards;
	};

	const text = (html: string): IntermediateCard['elements'] => [{ type: IntermediateElementType.TEXT, html }];

	describe('when the export is the pinboard of the test boards', () => {
		const setup = () => {
			const edumapsExport = parseExport(readEdumapsFixture('export-pinboard.json'));
			const expectedBoard: IntermediateBoard = {
				version: 1,
				source: { type: BOARD_IMPORT_EDUMAPS_SOURCE_TYPE },
				title: 'Testboard',
				description: '',
				tags: ['deutsch', 'unterricht', 'vorlagen'],
				background: { imageUrl: 'https://www.edumaps.de/img/mapbg/s21.svg' },
				fontFamily: 'Comic Sans MS',
				sections: [
					{
						title: '💡 Basics',
						color: '#2563eb',
						cards: [
							{
								title: 'Auswahl',
								elements: text(
									'<p>**Die **3 {stärksten}{#B12C21} Ideen *markieren* ++😋++ {a link}{https://fwu.de}. </p>' +
										'<p>[Tooltip]{Mein Tooltip}</p>' +
										'<p>?? This is a Spoiler!</p>' +
										'<p>Equation: \\( a^x \\)</p>' +
										'<p>&amp;&amp;msg:Popup!&amp;&amp;</p>' +
										'<p>---</p>' +
										'<p>||| Head 1 | Head 2 | Head 3<br>|| A1 | A2 | A3<br>|| B1 | B2 | B3</p>' +
										'<p>- Eins<br>- Zwei<br>- Drei</p>' +
										'<p>-- Eins<br>-- Zwei<br>-- Drei</p>' +
										'<p>&gt; Chocolate ice cream is the best. – Confuzius</p>' +
										'<p>!#anchor</p>'
								),
							},
							{
								title: 'Testbox',
								elements: text(
									'<p>QR: {qrcode:https://fwu.de}</p>' +
										'<p>Uploading a video:</p>' +
										'<p>https://www.edumaps.de/file/5801504382325554623.mp4/o507fq7 <br>' +
										'Screencast_From_2026-11-30_16-09-31.mp4</p>'
								),
							},
						],
					},
					{
						title: '🎬 More colors and files',
						color: '#ea580c',
						cards: [
							{
								title: 'Colorful!',
								color: '#2ecc4024',
								colorFilled: true,
								elements: text('<p>This is a very {green}{#2ECC40} box</p>'),
							},
							{
								title: '',
								elements: text('<p>https://www.edumaps.de/file/2034267836428846571.jpg/jdie5aw</p>'),
							},
							{
								title: '',
								elements: text('<p>https://www.edumaps.de/file/1853094538484257625.pdf/onzck1o</p>'),
							},
						],
					},
					{
						title: '✍️ More things',
						color: '#059669',
						width: IntermediateSectionWidth.DOUBLE,
						cards: [
							{
								title: 'Logo in der Mitte',
								collapsed: true,
								elements: text(
									'<p>Hier steht text, dann ein Bild</p>' +
										'<p>https://www.edumaps.de/file/2573465209542401875.png/81yofct <br>SVS.png</p>' +
										'<p>Dann wieder Text</p>'
								),
							},
							{
								title: 'Collaboration',
								elements: text(
									'<p>https://team.edumaps.de/p/www_371448_84762_o4nzu9tdnc<br>Teamtext vom 30.11.2026</p>'
								),
							},
							{
								title: 'Fonts+Colors',
								collapsed: true,
								elements: text(
									'<p>- {Black}{#2A2A48}<br>- {Red}{#FF3125}<br>- {Dark red}{#B12C21}<br>- {Orange}{#FF851B}</p>' +
										'<p>- {Blue}{#4267F5}<br>- {Ugly blue}{#34495E}<br>- {Purple}{#B10DC9}<br>- {Pink}{#F012BE}</p>' +
										'<p>{Background green}{#2ECC40#}</p>' +
										'<p>- {Custom orange 230,130,30}{#e6821e}<br>- {Custom 10,200,50}{#0ac832}</p>'
								),
							},
						],
					},
					{
						title: 'Unsupported stuff',
						color: '#4267f5',
						cards: [
							{ title: 'Questions', elements: text('<p>&lt;poll&gt;<br>Option A<br>Option B<br>&lt;/poll&gt;</p>') },
							{
								title: 'Checkboxes',
								elements: text('<p>&lt;check-yesno&gt;<br>A<br>B<br>C<br>&lt;/check-yesno&gt;</p>'),
							},
							{ title: 'Reactions', elements: text('<p>Comments, likes and evaluations</p>') },
							{ title: 'Countdown', elements: text('<p>&amp;&amp;count:60&amp;&amp;</p>') },
							{
								title: 'Password protection',
								passwordProtected: true,
								elements: text('<p>Super secret!</p>'),
							},
						],
					},
				],
			};

			return { edumapsExport, expectedBoard };
		};

		it('should map each column to a section and each box to a card, in the order of the source', () => {
			const { edumapsExport, expectedBoard } = setup();

			const result = mapEdumapsExport(edumapsExport, source);

			expect(result).toEqual(expectedBoard);
		});

		it('should not put the content of the export file into the source of the board', () => {
			const { edumapsExport } = setup();

			const result = mapEdumapsExport(edumapsExport, source);

			expect(result.source).not.toHaveProperty('content');
		});
	});

	describe('when the map is not a pinboard', () => {
		it.each(['1', '2', '3', '4', 1, '17'])('should reject the job for the map format %j', (mapformat) => {
			const edumapsExport = buildExport({ mapformat });

			const map = (): IntermediateBoard => mapEdumapsExport(edumapsExport, source);

			expect(map).toThrow(new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_BOARD_TYPE_NOT_SUPPORTED));
		});
	});

	describe('when the map format has the default value', () => {
		it.each(['0', 0, '', null, undefined, 'x', ['1']])('should map the map for the map format %j', (mapformat) => {
			const edumapsExport = buildExport({ mapformat }, []);

			const result = mapEdumapsExport(edumapsExport, source);

			expect(result.sections).toEqual([]);
		});
	});

	describe('when the map has a subtitle', () => {
		const setup = () => {
			const subtitle = 'Subtitle of the map';
			const edumapsExport = buildExport({ subtitle });

			return { edumapsExport, subtitle };
		};

		it('should map the subtitle to the description', () => {
			const { edumapsExport, subtitle } = setup();

			const result = mapEdumapsExport(edumapsExport, source);

			expect(result.description).toEqual(subtitle);
		});
	});

	describe('when the map has tags', () => {
		const setup = () => {
			const edumapsExport = buildExport({ tags: ' klasse5,6  erdkunde\twasser ' });
			const expectedTags = ['klasse5,6', 'erdkunde', 'wasser'];

			return { edumapsExport, expectedTags };
		};

		it('should split the tags only at spaces', () => {
			const { edumapsExport, expectedTags } = setup();

			const result = mapEdumapsExport(edumapsExport, source);

			expect(result.tags).toEqual(expectedTags);
		});
	});

	describe('when the map has no tags', () => {
		it.each([null, '', '  ', undefined, 5])('should map no tags for %j', (tags) => {
			const result = mapEdumapsExport(buildExport({ tags }), source);

			expect(result.tags).toBeUndefined();
		});
	});

	describe('when the map has a background', () => {
		it.each([
			['#1a2b3c', { color: '#1a2b3c' }],
			['https://www.edumaps.de/file/1.jpg/abc', { imageUrl: 'https://www.edumaps.de/file/1.jpg/abc' }],
			['s1', { imageUrl: 'https://www.edumaps.de/img/mapbg/s1.svg' }],
			['p0', { imageUrl: 'https://www.edumaps.de/img/mapbg/p0.jpg' }],
			['i33', { imageUrl: 'https://www.edumaps.de/img/mapbg/i33.jpg' }],
			[null, { imageUrl: 'https://www.edumaps.de/img/mapbg/s21.svg' }],
			['', { imageUrl: 'https://www.edumaps.de/img/mapbg/s21.svg' }],
		])('should map the background %j', (mapbg, expectedBackground) => {
			const result = mapEdumapsExport(buildExport({ mapbg }), source);

			expect(result.background).toEqual(expectedBackground);
		});

		it.each(['s22', 'i34', 'p4', 's0', 'x1', '../s1', 'http://example.org/image.jpg'])(
			'should map no background for the value %j that is not known',
			(mapbg) => {
				const result = mapEdumapsExport(buildExport({ mapbg }), source);

				expect(result.background).toBeUndefined();
			}
		);
	});

	describe('when the map has a font', () => {
		it.each([
			['0', 'Hanken Grotesk'],
			[null, 'Hanken Grotesk'],
			['1', 'Raleway'],
			[12, 'OpenDyslexic'],
			['17', 'Hanken Grotesk'],
			['18', 'Arial'],
			['99', 'Hanken Grotesk'],
		])('should map the font %j to its font family', (mapfont, expectedFontFamily) => {
			const result = mapEdumapsExport(buildExport({ mapfont }), source);

			expect(result.fontFamily).toEqual(expectedFontFamily);
		});
	});

	describe('when the export has no columns', () => {
		it.each([undefined, null, 'not a list', {}, []])('should map no sections for the paths %j', (paths) => {
			const result = mapEdumapsExport(buildExport({}, paths), source);

			expect(result.sections).toEqual([]);
		});
	});

	describe('when a column has properties', () => {
		const setup = () => {
			const path = {
				title: 'Column',
				annotation: 'Annotation of the column',
				color: '#2563eb',
				flags: '10',
				widthmode: '1',
				visiblefrom: '2026-12-24',
				visibleuntil: '2026-12-31 18:00:00',
			};
			const expectedSection = {
				title: 'Column',
				description: 'Annotation of the column',
				color: '#2563eb',
				width: IntermediateSectionWidth.WIDE,
				hidden: true,
				titleHidden: true,
				visibleFrom: '2026-12-24',
				visibleUntil: '2026-12-31 18:00:00',
				cards: [],
			};

			return { path, expectedSection };
		};

		it('should map the properties to the section', () => {
			const { path, expectedSection } = setup();

			const result = mapEdumapsExport(buildExport({}, [path]), source);

			expect(result.sections).toEqual([expectedSection]);
		});
	});

	describe('when a column has no boxes or only default values', () => {
		it.each([
			{},
			{ title: null, color: null, annotation: null, flags: null, widthmode: null, boxes: null },
			{ title: '', color: '', annotation: '', flags: '', widthmode: '', boxes: [] },
			{ title: 5, color: ['#fff'], annotation: {}, flags: 'x', widthmode: '7', boxes: 'no list' },
		])('should map %j to an empty section without title', (path) => {
			const result = mapEdumapsExport(buildExport({}, [path, 'no column', null]), source);

			expect(result.sections).toEqual([{ title: '', cards: [] }]);
		});
	});

	describe('when a box has properties', () => {
		const setup = () => {
			const box = {
				title: 'Box',
				subject: 'Label',
				color: '#2ecc4024',
				flags: String(4 + 16 + 32 + 64 + 8192 + 16384),
				visiblefrom: '2026-12-24 08:00:00',
				visibleuntil: '2026-12-31',
				content: 'Text',
			};
			const expectedCard: IntermediateCard = {
				title: 'Box',
				label: 'Label',
				color: '#2ecc4024',
				colorFilled: true,
				collapsed: true,
				contentHidden: true,
				passwordProtected: true,
				hidden: true,
				titleHidden: true,
				visibleFrom: '2026-12-24 08:00:00',
				visibleUntil: '2026-12-31',
				elements: text('<p>Text</p>'),
			};

			return { box, expectedCard };
		};

		it('should map the properties to the card', () => {
			const { box, expectedCard } = setup();

			const result = mapBoxes(box);

			expect(result).toEqual([expectedCard]);
		});

		it('should read flags that are a number', () => {
			const { box, expectedCard } = setup();

			const result = mapBoxes({ ...box, flags: Number(box.flags) });

			expect(result).toEqual([expectedCard]);
		});
	});

	describe('when a box has no title, no content or only default values', () => {
		it.each([
			{},
			{ title: null, content: null, color: null, subject: null, flags: null },
			{ title: '', content: '', color: '', subject: '', flags: '0' },
			{ title: ['x'], content: { text: 'x' }, color: 7, subject: 7, flags: '-4' },
			{ content: ' \n\n \r\n' },
		])('should map %j to a card without title and elements', (box) => {
			const result = mapBoxes(box, 'no box');

			expect(result).toEqual([{ title: '', elements: [] }]);
		});
	});

	describe('when the content of a box has HTML characters', () => {
		const setup = () => {
			const content = '<script>alert("x")</script> & <b>bold</b> &amp;';
			const expectedElements = text(
				'<p>&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &lt;b&gt;bold&lt;/b&gt; &amp;amp;</p>'
			);

			return { content, expectedElements };
		};

		it('should mask the characters', () => {
			const { content, expectedElements } = setup();

			const [card] = mapBoxes({ content });

			expect(card.elements).toEqual(expectedElements);
		});
	});

	describe('when the content of a box has paragraphs and line breaks', () => {
		it.each([
			['One\nTwo', '<p>One<br>Two</p>'],
			['One\r\nTwo\rThree', '<p>One<br>Two<br>Three</p>'],
			['One\n\nTwo', '<p>One</p><p>Two</p>'],
			['\n\nOne\n \n\n\nTwo\n\n', '<p>One</p><p>Two</p>'],
			['  indented\n\ttab', '<p>  indented<br>\ttab</p>'],
		])('should keep them for %j', (content, expectedHtml) => {
			const [card] = mapBoxes({ content });

			expect(card.elements).toEqual(text(expectedHtml));
		});
	});

	describe('when the content of a box is long', () => {
		const setup = () => {
			const content = 'x'.repeat(50000);
			const expectedElements = text(`<p>${content}</p>`);

			return { content, expectedElements };
		};

		it('should not shorten the content', () => {
			const { content, expectedElements } = setup();

			const [card] = mapBoxes({ title: content, content });

			expect(card.title).toEqual(content);
			expect(card.elements).toEqual(expectedElements);
		});
	});
});
