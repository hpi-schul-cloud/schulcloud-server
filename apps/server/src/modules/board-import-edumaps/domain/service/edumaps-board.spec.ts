import {
	type BoardImportSource,
	IntermediateAnnotationType,
	type IntermediateBoard,
	type IntermediateCard,
	IntermediateElementType,
	IntermediateSectionWidth,
} from '@modules/board-import';
import { BOARD_IMPORT_EDUMAPS_SOURCE_TYPE } from '../../board-import-edumaps.constants';
import { readEdumapsFixture } from '../../testing';
import { EdumapsNotSupportedKind } from './edumaps-content';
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
	const file = (name: string, url?: string, caption?: string): IntermediateCard['elements'][number] => {
		return {
			type: IntermediateElementType.FILE,
			name,
			...(url !== undefined && { url }),
			...(caption !== undefined && { caption }),
		};
	};
	const notSupported = (kind: EdumapsNotSupportedKind, html?: string): IntermediateCard['elements'][number] => {
		return { type: IntermediateElementType.NOT_SUPPORTED, kind, ...(html !== undefined && { html }) };
	};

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
									'<p><strong>Die </strong>3 <span style="color:#B12C21">stärksten</span> Ideen <em>markieren</em> ' +
										'<u>😋</u> <a href="https://fwu.de">a link</a>.</p>' +
										'<p><abbr>Tooltip (Mein Tooltip)</abbr></p>' +
										'<details><p>This is a Spoiler!</p></details>' +
										'<p>Equation: <span class="math-tex">\\( a^x \\)</span></p>' +
										'<p><span hidden>Popup!</span></p>' +
										'<hr>' +
										'<table><thead><tr><th>Head 1</th><th>Head 2</th><th>Head 3</th></tr></thead>' +
										'<tbody><tr><td>A1</td><td>A2</td><td>A3</td></tr><tr><td>B1</td><td>B2</td><td>B3</td></tr></tbody></table>' +
										'<ul><li>Eins</li><li>Zwei</li><li>Drei</li></ul>' +
										'<ol><li>Eins</li><li>Zwei</li><li>Drei</li></ol>' +
										'<blockquote><p>Chocolate ice cream is the best. – Confuzius</p></blockquote>'
								),
							},
							{
								title: 'Testbox',
								elements: [
									...text('<p>QR:</p>'),
									{ type: IntermediateElementType.QR_CODE, content: 'https://fwu.de' },
									...text('<p>Uploading a video:</p>'),
									file(
										'Screencast_From_2026-11-30_16-09-31.mp4',
										'https://www.edumaps.de/file/5801504382325554623.mp4/o507fq7',
										'Screencast_From_2026-11-30_16-09-31.mp4'
									),
									...text('<p>Recorded audio:</p>'),
									file('Klackklack.mp3', 'https://www.edumaps.de/file/12475503967514792322.mp3/507lshb', 'Klackklack'),
									...text('<p>Uploaded audio:</p>'),
									file(
										'Hummel_bee.mp3',
										'https://www.edumaps.de/file/15611058630230047387.mp3/l0qjho5',
										'Hummel_bee.mp3'
									),
								],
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
								elements: text('<p>This is a very <span style="color:#2ECC40">green</span> box</p>'),
							},
							{
								title: 'IMG',
								elements: [
									file('2034267836428846571.jpg', 'https://www.edumaps.de/file/2034267836428846571.jpg/jdie5aw'),
								],
							},
							{
								title: 'PDF',
								elements: [
									file('1853094538484257625.pdf', 'https://www.edumaps.de/file/1853094538484257625.pdf/onzck1o'),
								],
							},
							{
								title: 'True or false questions: Modes of vaccine action',
								elements: [
									file(
										'True or false questions: Modes of vaccine action.h5p',
										'https://playout.edumaps.de/h5p/de.siemensstiftung.114444.h5p',
										'True or false questions: Modes of vaccine action'
									),
									...text(
										'<p>Interactive exercise: With this exercise, students independently review and reinforce content on ' +
											'the modes of vaccine action. This interactive quiz queries content related to the modes of vaccine ' +
											'action in the human body. Note: The interactive exercise draws on and reviews the content of the ' +
											'“Vaccine functions and types” information sheet.</p>' +
											'<p><a href="https://www.edumaps.de/search/freemedia?id=de.siemensstiftung.114444">Medienquelle</a></p>'
									),
								],
							},
							{
								title: 'Nur wohin? (Einfache Sprache / mp3)',
								elements: [
									file(
										'Nur wohin? (Einfache Sprache-mp3).mp3',
										'https://playout.edumaps.de/mp3/sodix-0001094029.mp3',
										'Nur wohin? (Einfache Sprache / mp3)'
									),
									...text(
										'<p>Alina möchte ihren Geburtstag mit allen Lieblingsmenschen feiern. Doch es ist gar nicht so einfach, ' +
											'einen Ort dafür zu finden. Eine Geschichte über gesellschaftliche Barrieren und den Willen, sie zu ' +
											'überwinden. Dies ist die Audio-Datei der Kurzgeschichte „Nur wohin?“ von Britta Redweik in ' +
											'Einfacher Sprache.</p>' +
											'<p><a href="https://www.edumaps.de/search/freemedia?id=sodix-0001094029">Medienquelle</a></p>'
									),
								],
							},
							{
								title: '',
								elements: [
									file('11379516270189492021.h5p', 'https://www.edumaps.de/file/11379516270189492021.h5p/lv8e443'),
								],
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
								elements: [
									...text('<p>Hier steht text, dann ein Bild</p>'),
									file('SVS.png', 'https://www.edumaps.de/file/2573465209542401875.png/81yofct', 'SVS.png'),
									...text('<p>Dann wieder Text</p>'),
								],
							},
							{
								title: 'Collaboration',
								elements: [
									{
										type: IntermediateElementType.COLLABORATIVE_TEXT,
										url: 'https://team.edumaps.de/p/www_371448_84762_o4nzu9tdnc',
										textUrl: 'https://team.edumaps.de/p/www_371448_84762_o4nzu9tdnc/export/html',
									},
									...text('<p>Teamtext vom 30.11.2026</p>'),
								],
							},
							{
								title: 'Fonts+Colors',
								collapsed: true,
								elements: text(
									'<ul><li><span style="color:#2A2A48">Black</span></li><li><span style="color:#FF3125">Red</span></li>' +
										'<li><span style="color:#B12C21">Dark red</span></li><li><span style="color:#FF851B">Orange</span></li></ul>' +
										'<ul><li><span style="color:#4267F5">Blue</span></li><li><span style="color:#34495E">Ugly blue</span></li>' +
										'<li><span style="color:#B10DC9">Purple</span></li><li><span style="color:#F012BE">Pink</span></li></ul>' +
										'<p><span style="background-color:#2ECC40">Background green</span></p>' +
										'<ul><li><span style="color:#e6821e">Custom orange 230,130,30</span></li>' +
										'<li><span style="color:#0ac832">Custom 10,200,50</span></li></ul>'
								),
							},
							{
								title: 'Arbeitsblatt "OER 04 Was haben Staatsschulden mit mir zu tun?"',
								elements: [
									file(
										'Arbeitsblatt "OER 04 Was haben Staatsschulden mit mir zu tun?".odt',
										'https://playout.edumaps.de/odt/sodix-0001004518.odt',
										'Arbeitsblatt "OER 04 Was haben Staatsschulden mit mir zu tun?"'
									),
									...text(
										'<p>Auch bei Staatsschulden gilt: Wer heute Kredite aufnimmt, muss sie in der Zukunft zurückzahlen. ' +
											'Was bedeutet das für junge Menschen und kommende Generationen? Das Arbeitsblatt befragt, wofür der ' +
											'Staat Geld ausgeben sollte.</p>' +
											'<p><a href="https://www.edumaps.de/search/freemedia?id=sodix-0001004518">Medienquelle</a></p>'
									),
								],
							},
							{
								title: 'Sound collage: Types of noise',
								collapsed: true,
								elements: [
									file(
										'Sound collage: Types of noise.mp3',
										'https://playout.edumaps.de/mp3/de.siemensstiftung.101794.mp3',
										'Sound collage: Types of noise'
									),
									...text(
										'<p>Recording: Sound collage, suitable for conscious differentiation of different sources and causes ' +
											'of noise. Noise is always disturbing and annoying. Even if it is not consciously perceived, it puts ' +
											'a strain on the brain and on the autonomic nervous system. There are several causes of noise: road ' +
											'traffic, loud radio music, children shouting, machines on a building site etc. Information and ' +
											'ideas: Recording to be listened to closely. Who can hear which source of noise in the recording? ' +
											'Relevant for teaching: Structure and function of a sensory organ Senses discover the environment ' +
											'Games to practise using the senses</p>' +
											'<p><a href="https://www.edumaps.de/search/freemedia?id=de.siemensstiftung.101794">Medienquelle</a></p>'
									),
								],
							},
						],
					},
					{
						title: 'Unsupported stuff',
						color: '#4267f5',
						cards: [
							{
								title: 'Questions',
								elements: [notSupported(EdumapsNotSupportedKind.POLL, '<ul><li>Option A</li><li>Option B</li></ul>')],
							},
							{
								title: 'Checkboxes',
								elements: [notSupported(EdumapsNotSupportedKind.CHECKLIST, '<ul><li>A</li><li>B</li><li>C</li></ul>')],
							},
							{ title: 'Reactions', elements: text('<p>Comments, likes and evaluations</p>') },
							{ title: 'Countdown', elements: [notSupported(EdumapsNotSupportedKind.COUNTDOWN)] },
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

	describe('when the map is a timeline', () => {
		const setup = () => {
			const paths = [
				{ title: 'First', boxes: [{ title: 'Box 1', position: '120 80' }] },
				{ title: 'Second', boxes: [{ title: 'Box 2' }, { title: 'Box 3' }] },
			];
			const edumapsExport = buildExport({ mapformat: '1' }, paths);
			const pinboard = mapEdumapsExport(buildExport({}, paths), source);

			return { edumapsExport, pinboard };
		};

		it('should map each column to a section, as for a pinboard', () => {
			const { edumapsExport, pinboard } = setup();

			const result = mapEdumapsExport(edumapsExport, source);

			expect(result).toEqual(pinboard);
			expect(result.sections).toHaveLength(2);
		});
	});

	describe('when the export is the sticker wall of the test boards', () => {
		const setup = () => {
			const edumapsExport = parseExport(readEdumapsFixture('export-sticker-wall.json'));
			const columnColors = ['#2563eb', '#ea580c'];
			const expectedCards = [
				expect.objectContaining({ title: 'Auswahl', color: columnColors[0], position: { top: 0, left: 0 } }),
				expect.objectContaining({ title: 'Testbox', color: columnColors[0], position: { top: 0, left: 350 } }),
				expect.objectContaining({ title: 'Colorful!', color: '#2ecc4024', position: { top: 0, left: 700 } }),
				expect.objectContaining({ color: columnColors[1], position: { top: -58, left: 1091 } }),
			];

			return { edumapsExport, expectedCards };
		};

		it('should map all boxes to one section with the title of the map, each with its position', () => {
			const { edumapsExport, expectedCards } = setup();

			const result = mapEdumapsExport(edumapsExport, source);

			expect(result.sections).toEqual([{ title: edumapsExport.title, cards: expectedCards }]);
		});

		it('should map the arrow to an annotation', () => {
			const { edumapsExport } = setup();

			const result = mapEdumapsExport(edumapsExport, source);

			expect(result.annotations).toEqual([{ type: IntermediateAnnotationType.ARROW }]);
		});
	});

	describe('when a box of a gallery or journal has a position', () => {
		it.each(['3', '4'])('should not map the position for the map format %j', (mapformat) => {
			const edumapsExport = buildExport({ mapformat }, [{ boxes: [{ title: 'Box', position: '120 80' }] }]);

			const result = mapEdumapsExport(edumapsExport, source);

			expect(result.sections[0].cards[0].position).toBeUndefined();
		});
	});

	describe('when the map has arrows and labels', () => {
		const setup = () => {
			const edumapsExport = parseExport({
				formatversion: 3,
				mapdata: { title: 'Map', mapformat: '2' },
				arrows: [{ position: '0 0 50 50' }, 'not an arrow'],
				labels: [{ position: '0 0 50 50', content: 'Label' }],
			});
			const expectedAnnotations = [
				{ type: IntermediateAnnotationType.ARROW },
				{ type: IntermediateAnnotationType.LABEL },
			];

			return { edumapsExport, expectedAnnotations };
		};

		it('should map each arrow and label to an annotation without content', () => {
			const { edumapsExport, expectedAnnotations } = setup();

			const result = mapEdumapsExport(edumapsExport, source);

			expect(result.annotations).toEqual(expectedAnnotations);
		});
	});

	describe('when a map of another format than the sticker wall has arrows and labels', () => {
		it.each(['0', '1', '3', '4', '99'])('should map no annotations for the map format %j', (mapformat) => {
			const edumapsExport = parseExport({
				formatversion: 3,
				mapdata: { title: 'Map', mapformat },
				arrows: [{ position: '0 0 50 50' }],
				labels: [{ position: '0 0 50 50', content: 'Label' }],
			});

			const result = mapEdumapsExport(edumapsExport, source);

			expect(result).not.toHaveProperty('annotations');
		});
	});

	describe('when the map has no arrows and labels', () => {
		it('should map no annotations', () => {
			const edumapsExport = buildExport({ mapformat: '2' }, []);

			const result = mapEdumapsExport(edumapsExport, source);

			expect(result).not.toHaveProperty('annotations');
		});
	});

	describe('when a box of a sticker wall has no readable position', () => {
		it.each([null, undefined, '', '120', '120 80 40', 'x y', '1.5 2'])(
			'should map the box without a position for %j',
			(position) => {
				const edumapsExport = buildExport({ mapformat: '2' }, [{ boxes: [{ title: 'Box', position }] }]);

				const result = mapEdumapsExport(edumapsExport, source);

				expect(result.sections[0].cards[0].position).toBeUndefined();
			}
		);
	});

	describe('when the map has no columns in its format', () => {
		const setup = () => {
			const from = '2027-07-01T08:00:00Z';
			const until = '2027-08-01T08:00:00Z';
			const columnColor = '#2563eb';
			const boxColor = '#ea580c';
			const paths = [
				{
					title: 'Column',
					annotation: 'Description',
					color: columnColor,
					flags: '8',
					visiblefrom: from,
					visibleuntil: until,
					boxes: [{ title: 'First' }, { title: 'Second', color: boxColor, visiblefrom: until }],
				},
				{ title: 'Other column', boxes: [{ title: 'Third' }] },
			];
			const expectedCards = [
				expect.objectContaining({
					title: 'First',
					color: columnColor,
					hidden: true,
					visibleFrom: from,
					visibleUntil: until,
				}),
				expect.objectContaining({
					title: 'Second',
					color: boxColor,
					hidden: true,
					visibleFrom: until,
					visibleUntil: until,
				}),
				{ title: 'Third', elements: [] },
			];

			return { paths, expectedCards };
		};

		it.each(['2', '3', '4'])(
			'should give the colour and the visibility of the column to its boxes for the map format %j',
			(mapformat) => {
				const { paths, expectedCards } = setup();
				const edumapsExport = buildExport({ mapformat }, paths);

				const result = mapEdumapsExport(edumapsExport, source);

				expect(result.sections).toEqual([{ title: edumapsExport.title, cards: expectedCards }]);
				expect(result).not.toHaveProperty('layoutNotKnown');
			}
		);
	});

	describe('when a box of a map without columns has a colour that is not visible', () => {
		it.each(['#ea580c00', 'not a colour'])('should give the colour of the column to the box for %j', (boxColor) => {
			const columnColor = '#2563eb';
			const paths = [{ color: columnColor, boxes: [{ title: 'Box', color: boxColor }] }];
			const edumapsExport = buildExport({ mapformat: '3' }, paths);

			const result = mapEdumapsExport(edumapsExport, source);

			expect(result.sections[0].cards[0].color).toBe(columnColor);
		});
	});

	describe('when the map format is not known', () => {
		it.each(['5', 17])('should map the map as a pinboard and mark the layout as not known for %j', (mapformat) => {
			const paths = [{ title: 'Column', boxes: [{ title: 'Box', position: '120 80' }] }];
			const edumapsExport = buildExport({ mapformat }, paths);
			const pinboard = mapEdumapsExport(buildExport({}, paths), source);

			const result = mapEdumapsExport(edumapsExport, source);

			expect(result).toEqual({ ...pinboard, layoutNotKnown: true });
		});
	});

	describe('when the map format has the default value', () => {
		it.each(['0', 0, '', null, undefined, 'x', ['1']])('should map the map for the map format %j', (mapformat) => {
			const edumapsExport = buildExport({ mapformat }, []);

			const result = mapEdumapsExport(edumapsExport, source);

			expect(result.sections).toEqual([]);
			expect(result).not.toHaveProperty('layoutNotKnown');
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
