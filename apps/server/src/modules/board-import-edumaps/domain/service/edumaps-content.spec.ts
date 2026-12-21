import { type IntermediateElement, IntermediateElementType } from '@modules/board-import';
import {
	EdumapsNotSupportedKind,
	isEdumapsPlayerLink,
	isEdumapsUploadLink,
	mapEdumapsContent,
} from './edumaps-content';

describe(mapEdumapsContent.name, () => {
	const text = (html: string): IntermediateElement => {
		return { type: IntermediateElementType.TEXT, html };
	};
	const link = (url: string): IntermediateElement => {
		return { type: IntermediateElementType.LINK, url };
	};
	const qrCode = (content: string): IntermediateElement => {
		return { type: IntermediateElementType.QR_CODE, content };
	};
	const file = (name: string, url?: string, caption?: string): IntermediateElement => {
		return {
			type: IntermediateElementType.FILE,
			name,
			...(url !== undefined && { url }),
			...(caption !== undefined && { caption }),
		};
	};
	const notSupported = (kind: EdumapsNotSupportedKind, html?: string): IntermediateElement => {
		return { type: IntermediateElementType.NOT_SUPPORTED, kind, ...(html !== undefined && { html }) };
	};
	const collaborativeText = (url: string, textUrl?: string): IntermediateElement => {
		return { type: IntermediateElementType.COLLABORATIVE_TEXT, url, ...(textUrl !== undefined && { textUrl }) };
	};

	describe('when the content is empty', () => {
		it.each(['', '\n\n', '  \r\n  '])('should give no element for %j', (content) => {
			const result = mapEdumapsContent(content);

			expect(result).toEqual([]);
		});
	});

	describe('when the content is only text', () => {
		it('should give one text element with the converted markup', () => {
			const content = 'First **line**\r\nSecond line\n\n- One\n- Two';

			const result = mapEdumapsContent(content);

			expect(result).toEqual([
				text('<p>First <strong>line</strong><br>Second line</p><ul><li>One</li><li>Two</li></ul>'),
			]);
		});
	});

	describe('when a paragraph is only a link to another site', () => {
		const setup = () => {
			const content = 'Before\n\nhttps://example.com/page?a=1\n\nAfter';
			const expectedElements = [text('<p>Before</p>'), link('https://example.com/page?a=1'), text('<p>After</p>')];

			return { content, expectedElements };
		};

		it('should give a link element between the text before and the text after', () => {
			const { content, expectedElements } = setup();

			const result = mapEdumapsContent(content);

			expect(result).toEqual(expectedElements);
		});
	});

	describe('when a paragraph starts with a link to another site and has a caption', () => {
		it('should give a link element and the caption as text', () => {
			const content = 'https://example.com/page The caption\nof the **link**';

			const result = mapEdumapsContent(content);

			expect(result).toEqual([
				link('https://example.com/page'),
				text('<p>The caption<br>of the <strong>link</strong></p>'),
			]);
		});

		it('should keep the lines of the caption, without editor notes', () => {
			const content = 'https://example.com/page\n// only for editors\n- One\n- Two';

			const result = mapEdumapsContent(content);

			expect(result).toEqual([link('https://example.com/page'), text('<ul><li>One</li><li>Two</li></ul>')]);
		});
	});

	describe('when a link is not the first word of a paragraph', () => {
		it.each([
			['See https://example.com/page', '<p>See https://example.com/page</p>'],
			['Text\nhttps://example.com/page', '<p>Text<br>https://example.com/page</p>'],
			['{Source}{https://example.com/page}', '<p><a href="https://example.com/page">Source</a></p>'],
			['http://', '<p>http://</p>'],
			['ftp://example.com/file', '<p>ftp://example.com/file</p>'],
		])('should keep %j in the text', (content, expectedHtml) => {
			const result = mapEdumapsContent(content);

			expect(result).toEqual([text(expectedHtml)]);
		});
	});

	describe('when a paragraph starts with the link of an uploaded file', () => {
		it.each<[string, string, string | undefined]>([
			['https://www.edumaps.de/file/123.jpg/key', '123.jpg', undefined],
			['https://www.edumaps.de/file/123.png/key \nLogo.png', 'Logo.png', 'Logo.png'],
			['https://www.edumaps.de/file/123.PNG/key\nLogo.png', 'Logo.png', 'Logo.png'],
			['https://www.edumaps.de/file/123.pdf/key My worksheet', 'My worksheet.pdf', 'My worksheet'],
			['https://www.edumaps.de/file/123.pdf/key\nPart 1/2 of a\\b', 'Part 1-2 of a-b.pdf', 'Part 1/2 of a\\b'],
			['https://www.edumaps.de/file/my%20file.pdf/key', 'my file.pdf', undefined],
			['https://www.edumaps.de/file/100%.pdf/key', '100%.pdf', undefined],
			['https://www.edumaps.de/file/123.pdf/key\n.pdf', '123.pdf', '.pdf'],
			['https://www.edumaps.de/file/a%2Fb.pdf/key', 'a-b.pdf', undefined],
			['https://www.edumaps.de/file/123.pdf/key\nSheet.pdf (pdf)', 'Sheet.pdf', 'Sheet.pdf'],
			['https://www.edumaps.de/file/123.pdf/key\nSheet  (PDF)', 'Sheet.pdf', 'Sheet'],
		])(
			'should give a file element with the address, the name and the caption for %j',
			(content, expectedName, expectedCaption) => {
				const address = content.split(/\s/)[0];

				const result = mapEdumapsContent(content);

				expect(result).toEqual([file(expectedName, new URL(address).href, expectedCaption)]);
			}
		);

		it('should give the first line of the caption as the name and the other lines as text', () => {
			const content = 'https://www.edumaps.de/file/123.pdf/key\nWorksheet.pdf\nPlease finish by Friday.';

			const result = mapEdumapsContent(content);

			expect(result).toEqual([
				file('Worksheet.pdf', 'https://www.edumaps.de/file/123.pdf/key', 'Worksheet.pdf'),
				text('<p>Please finish by Friday.</p>'),
			]);
		});

		it('should not give an editor note as the name', () => {
			const content = 'https://www.edumaps.de/file/123.pdf/key\n// only for editors\nWorksheet';

			const result = mapEdumapsContent(content);

			expect(result).toEqual([file('Worksheet.pdf', 'https://www.edumaps.de/file/123.pdf/key', 'Worksheet')]);
		});

		it('should shorten a long caption in the name, keep the extension and keep the full caption', () => {
			const caption = 'a'.repeat(300);
			const content = `https://www.edumaps.de/file/123.pdf/key\n${caption}`;

			const result = mapEdumapsContent(content);

			expect(result).toEqual([file(`${'a'.repeat(100)}.pdf`, 'https://www.edumaps.de/file/123.pdf/key', caption)]);
		});

		it('should keep the order of text, file and text', () => {
			const content = 'Before\n\nhttps://www.edumaps.de/file/123.png/key \nLogo.png\n\nAfter';

			const result = mapEdumapsContent(content);

			expect(result).toEqual([
				text('<p>Before</p>'),
				file('Logo.png', 'https://www.edumaps.de/file/123.png/key', 'Logo.png'),
				text('<p>After</p>'),
			]);
		});
	});

	describe('when a paragraph starts with the link of a file of the media library', () => {
		it.each<[string, string, string | undefined]>([
			['https://playout.edumaps.de/mp3/sodix-1.mp3\nA story (mp3)', 'A story.mp3', 'A story'],
			['https://playout.edumaps.de/odt/sodix-2.odt\nSheet "A / B?" (odt)', 'Sheet "A-B?".odt', 'Sheet "A / B?"'],
			['https://playout.edumaps.de/h5p/de.example.3.h5p', 'de.example.3.h5p', undefined],
		])(
			'should give a file element with the address, the name and the caption for %j',
			(content, expectedName, expectedCaption) => {
				const address = content.split(/\s/)[0];

				const result = mapEdumapsContent(content);

				expect(result).toEqual([file(expectedName, address, expectedCaption)]);
			}
		);
	});

	describe('when a paragraph starts with the link of an uploaded video or audio file', () => {
		it.each<[string, string, string | undefined]>([
			['https://www.edumaps.de/file/123.mp4/key \nScreencast.mp4', 'Screencast.mp4', 'Screencast.mp4'],
			['https://www.edumaps.de/file/123.WEBM/key', '123.WEBM', undefined],
			['https://www.edumaps.de/file/123.mp3/key \nBee.mp3', 'Bee.mp3', 'Bee.mp3'],
		])('should give a file element with the link for %j', (content, expectedName, expectedCaption) => {
			const address = content.split(/\s/)[0];

			const result = mapEdumapsContent(content);

			expect(result).toEqual([file(expectedName, address, expectedCaption)]);
		});
	});

	describe('when a paragraph starts with a link to Edumaps that is not a file', () => {
		it.each([
			['https://www.edumaps.de/file/', 'https://www.edumaps.de/file/'],
			['https://www.edumaps.de/file/no-extension/key', 'https://www.edumaps.de/file/no-extension/key'],
			['https://www.edumaps.de/docs/json', 'https://www.edumaps.de/docs/json'],
			['https://playout.edumaps.de/', 'https://playout.edumaps.de/'],
			['http://www.edumaps.de/file/123.pdf/key', 'http://www.edumaps.de/file/123.pdf/key'],
		])('should give a link element for %j', (content, expectedUrl) => {
			const result = mapEdumapsContent(content);

			expect(result).toEqual([link(expectedUrl)]);
		});
	});

	describe('when a paragraph starts with the link of a team text', () => {
		it('should give a collaborative text with the address and the address of its text, and keep the caption as text', () => {
			const url = 'https://team.edumaps.de/p/www_1_2_abc';
			const textUrl = 'https://team.edumaps.de/p/www_1_2_abc/export/html';
			const content = `${url} Team text\nof today\n\nAfter`;

			const result = mapEdumapsContent(content);

			expect(result).toEqual([collaborativeText(url, textUrl), text('<p>Team text<br>of today</p><p>After</p>')]);
		});

		it('should give the address of the text without the query of the address', () => {
			const url = 'https://team.edumaps.de/p/www_1_2_abc/?lang=de';
			const textUrl = 'https://team.edumaps.de/p/www_1_2_abc/export/html';

			const result = mapEdumapsContent(url);

			expect(result).toEqual([collaborativeText(url, textUrl)]);
		});

		it.each(['http://team.edumaps.de/p/www_1_2_abc', 'https://team.edumaps.de/', 'https://team.edumaps.de/p/a/b'])(
			'should give no address of the text for %s',
			(url) => {
				const result = mapEdumapsContent(url);

				expect(result).toEqual([collaborativeText(new URL(url).href)]);
			}
		);
	});

	describe('when the content has a widget', () => {
		it.each([
			[
				'<poll>\nOption A\nOption B\n</poll>',
				EdumapsNotSupportedKind.POLL,
				'<ul><li>Option A</li><li>Option B</li></ul>',
			],
			['<poll1>\nOption A\n</poll1>', EdumapsNotSupportedKind.POLL, '<ul><li>Option A</li></ul>'],
			['<poll-hide>\nOption A\n</poll-hide>', EdumapsNotSupportedKind.POLL, '<ul><li>Option A</li></ul>'],
			['<check>\nA\n</check>', EdumapsNotSupportedKind.CHECKLIST, '<ul><li>A</li></ul>'],
			['<check-yesno>\nA\nB\n</check-yesno>', EdumapsNotSupportedKind.CHECKLIST, '<ul><li>A</li><li>B</li></ul>'],
			['<check-yesno>\nA\nB\n<check-yesno>', EdumapsNotSupportedKind.CHECKLIST, '<ul><li>A</li><li>B</li></ul>'],
			[
				'<check>\nA\n<check-yesno>\n</check>',
				EdumapsNotSupportedKind.CHECKLIST,
				'<ul><li>A</li><li>&lt;check-yesno&gt;</li></ul>',
			],
			[
				'<poll>\nScan {qrcode: https://a.de }\nWait &&count:60&&\n&&count:30&&\n</poll>',
				EdumapsNotSupportedKind.POLL,
				'<ul><li>Scan https://a.de</li><li>Wait</li></ul>',
			],
			[
				'<poll>\n**A**\n\n// note\n<b>\n</poll>',
				EdumapsNotSupportedKind.POLL,
				'<ul><li><strong>A</strong></li><li>&lt;b&gt;</li></ul>',
			],
		])('should give a not supported element with the kind and the entries as a list for %j', (content, kind, html) => {
			const result = mapEdumapsContent(`Before\n\n${content}\n\nAfter`);

			expect(result).toEqual([text('<p>Before</p>'), notSupported(kind, html), text('<p>After</p>')]);
		});

		it('should give the question and the answers of a quiz without the mark of the correct answer', () => {
			const content = '<quiz>\nHow many legs?\n6\n#8\n# 10\n</quiz>';
			const expectedHtml = '<p>How many legs?</p><ul><li>6</li><li>8</li><li>10</li></ul>';

			const result = mapEdumapsContent(content);

			expect(result).toEqual([notSupported(EdumapsNotSupportedKind.QUIZ, expectedHtml)]);
		});

		it.each([
			['<test1-en>\nword\n</test1>', EdumapsNotSupportedKind.LANGUAGE_EXERCISE],
			['<poll>\n</poll>', EdumapsNotSupportedKind.POLL],
			['<quiz>\n</quiz>', EdumapsNotSupportedKind.QUIZ],
			['&&count:60&&', EdumapsNotSupportedKind.COUNTDOWN],
		])('should give a not supported element without text for %j', (content, expectedKind) => {
			const result = mapEdumapsContent(`Before\n\n${content}\n\nAfter`);

			expect(result).toEqual([text('<p>Before</p>'), notSupported(expectedKind), text('<p>After</p>')]);
		});

		it('should give a QR code with its content', () => {
			const result = mapEdumapsContent('Before\n\n{qrcode: https://example.com/a?b=1 }\n\nAfter');

			expect(result).toEqual([text('<p>Before</p>'), qrCode('https://example.com/a?b=1'), text('<p>After</p>')]);
		});

		it('should give a QR code of other content after its text, and no QR code without content', () => {
			const result = mapEdumapsContent('Scan {qrcode:My **secret** text} now {qrcode: }');

			expect(result).toEqual([text('<p>Scan now</p>'), qrCode('My **secret** text')]);
		});

		it('should put the QR codes and countdowns of a line after the text, in the order of the source', () => {
			const content = 'QR: {qrcode:https://example.com} and &&count:60&& here';

			const result = mapEdumapsContent(content);

			expect(result).toEqual([
				text('<p>QR: and here</p>'),
				qrCode('https://example.com'),
				notSupported(EdumapsNotSupportedKind.COUNTDOWN),
			]);
		});

		it('should keep a spoiler with a QR code whole', () => {
			const content = '?? Hidden {qrcode:https://example.com} the answer is 42\nmore';

			const result = mapEdumapsContent(content);

			expect(result).toEqual([
				text('<details><p>Hidden the answer is 42<br>more</p></details>'),
				qrCode('https://example.com'),
			]);
		});

		it('should keep a format around a QR code', () => {
			const content = '**Scan {qrcode:https://example.com} now**';

			const result = mapEdumapsContent(content);

			expect(result).toEqual([text('<p><strong>Scan now</strong></p>'), qrCode('https://example.com')]);
		});

		it('should keep italic text around a QR code', () => {
			const content = '*Scan {qrcode:https://example.com}*';

			const result = mapEdumapsContent(content);

			expect(result).toEqual([text('<p><em>Scan</em></p>'), qrCode('https://example.com')]);
		});

		it('should not add a space where the QR code touches a word', () => {
			const content = 'Scan{qrcode:https://example.com}.';

			const result = mapEdumapsContent(content);

			expect(result).toEqual([text('<p>Scan.</p>'), qrCode('https://example.com')]);
		});

		it.each(['Scan {qrcode:https://example.com}now', 'Scan{qrcode:https://example.com} now'])(
			'should keep the space between two words when the QR code has a space on one side: %s',
			(content) => {
				const result = mapEdumapsContent(content);

				expect(result).toEqual([text('<p>Scan now</p>'), qrCode('https://example.com')]);
			}
		);

		it('should put a QR code before the text after a blank line', () => {
			const content = '{qrcode:https://example.com}\n\nText';

			const result = mapEdumapsContent(content);

			expect(result).toEqual([qrCode('https://example.com'), text('<p>Text</p>')]);
		});

		it('should put a QR code after a link before the text after a blank line', () => {
			const content = 'https://example.com\n\n{qrcode:https://example.org}\n\nText';

			const result = mapEdumapsContent(content);

			expect(result).toEqual([link('https://example.com/'), qrCode('https://example.org'), text('<p>Text</p>')]);
		});

		it('should give each of the widgets that follow each other', () => {
			const content = 'A {qrcode:https://example.com}  &&count:60&& {qrcode:https://example.org} B';

			const result = mapEdumapsContent(content);

			expect(result).toEqual([
				text('<p>A B</p>'),
				qrCode('https://example.com'),
				notSupported(EdumapsNotSupportedKind.COUNTDOWN),
				qrCode('https://example.org'),
			]);
		});

		it('should put a QR code before a heading that ends its paragraph', () => {
			const content = 'Scan {qrcode:https://example.com}\n# Next\nMore';

			const result = mapEdumapsContent(content);

			expect(result).toEqual([text('<p>Scan</p>'), qrCode('https://example.com'), text('<h1>Next</h1><p>More</p>')]);
		});

		it('should put a QR code in a list after the list', () => {
			const content = '- A {qrcode:https://example.com}\n- B\n```\ncode\n```';

			const result = mapEdumapsContent(content);

			expect(result).toEqual([
				text('<ul><li>A</li><li>B</li></ul>'),
				qrCode('https://example.com'),
				text('<pre><code>code</code></pre>'),
			]);
		});

		it('should keep a block quote with a QR code and an empty line whole', () => {
			const content = '>>>\nA {qrcode:https://example.com}\n\nB\n<<<\nAfter';

			const result = mapEdumapsContent(content);

			expect(result).toEqual([
				text('<blockquote><p>A</p><p>B</p></blockquote>'),
				qrCode('https://example.com'),
				text('<p>After</p>'),
			]);
		});

		it('should not end a widget at the end of a widget of another kind', () => {
			const content = '<poll>\nA\n\nImportant text\n\n<quiz>\nQ\n</quiz>';

			const result = mapEdumapsContent(content);

			expect(result).toEqual([
				text('<p>&lt;poll&gt;<br>A</p><p>Important text</p>'),
				notSupported(EdumapsNotSupportedKind.QUIZ, '<p>Q</p>'),
			]);
		});

		it('should keep a widget that has no end as text', () => {
			const content = '<poll>\nOption A';

			const result = mapEdumapsContent(content);

			expect(result).toEqual([text('<p>&lt;poll&gt;<br>Option A</p>')]);
		});

		it('should keep each widget that has no end as text', () => {
			const content = '<poll>\nOption A\n<poll>\nOption B';

			const result = mapEdumapsContent(content);

			expect(result).toEqual([text('<p>&lt;poll&gt;<br>Option A<br>&lt;poll&gt;<br>Option B</p>')]);
		});
	});

	describe('when the content has text that Edumaps reads aloud', () => {
		it('should mark only the text elements of that text', () => {
			const content = 'Listen: <audio-en>Hello</audio>\n\nhttps://example.com\n\nNot read';

			const result = mapEdumapsContent(content);

			expect(result).toEqual([
				{ type: IntermediateElementType.TEXT, html: '<p>Listen: Hello</p>', readAloud: true },
				link('https://example.com/'),
				text('<p>Not read</p>'),
			]);
		});
	});

	describe('when a line has a long run of spaces', () => {
		// A search that starts again at each space takes minutes for this line. The limit is far above the normal time.
		it('should map the line in a short time', () => {
			const content = `A${' '.repeat(200000)}B`;
			const maxMilliseconds = 2000;

			const start = performance.now();
			const result = mapEdumapsContent(content);
			const milliseconds = performance.now() - start;

			expect(result).toEqual([text(`<p>${content}</p>`)]);
			expect(milliseconds).toBeLessThan(maxMilliseconds);
		});
	});

	describe('when a code block has lines that look like a file, a link or a widget', () => {
		it('should keep the lines as code', () => {
			const content = '```\n\nhttps://www.edumaps.de/file/123.pdf/key\n<poll>\nA\n</poll>\n&&count:60&&\n```';

			const result = mapEdumapsContent(content);

			expect(result).toEqual([
				text(
					'<pre><code>\nhttps://www.edumaps.de/file/123.pdf/key\n&lt;poll&gt;\nA\n&lt;/poll&gt;\n&amp;&amp;count:60&amp;&amp;</code></pre>'
				),
			]);
		});
	});
});

describe('isEdumapsUploadLink', () => {
	it.each([
		'https://www.edumaps.de/file/123.mp4/key',
		'https://www.edumaps.de/file/123.pdf/key',
		'https://www.edumaps.de/file/123.png',
	])('should be true for the link of an uploaded file: %s', (address) => {
		expect(isEdumapsUploadLink(address)).toBe(true);
	});

	it.each([
		'https://www.edumaps.de/u/1/123.mp4',
		'https://www.edumaps.de/file/',
		'https://playout.edumaps.de/mp3/sodix-1.mp3',
		'https://other.example/file/123.mp4/key',
		'not an address',
	])('should be false for %s', (address) => {
		expect(isEdumapsUploadLink(address)).toBe(false);
	});
});

describe('isEdumapsPlayerLink', () => {
	it.each([
		'https://www.edumaps.de/file/123.mp4/key',
		'https://www.edumaps.de/file/123.mp3/key',
		'https://www.edumaps.de/file/123.unknown/key',
	])('should be true for the link of an uploaded file that can give a player page: %s', (address) => {
		expect(isEdumapsPlayerLink(address)).toBe(true);
	});

	it.each([
		'https://www.edumaps.de/file/123.png/key',
		'https://www.edumaps.de/file/123.JPG/key',
		'https://www.edumaps.de/file/123.pdf/key',
		'https://www.edumaps.de/file/123.h5p/key',
		'https://playout.edumaps.de/mp3/sodix-1.mp3',
		'not an address',
	])('should be false for %s', (address) => {
		expect(isEdumapsPlayerLink(address)).toBe(false);
	});
});
