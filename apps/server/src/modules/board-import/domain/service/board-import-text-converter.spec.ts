import { sanitizeRichText } from '@shared/controller/transformer';
import { InputFormat } from '@shared/domain/types';
import { INTERMEDIATE_CARD_REFERENCE_ATTRIBUTE } from '../type';
import { convertBoardImportText } from './board-import-text-converter';

describe(convertBoardImportText.name, () => {
	describe('when the source has formats that the text element knows', () => {
		it.each([
			['a paragraph', '<p>Text</p>', '<p>Text</p>'],
			['text without a block', 'Text', '<p>Text</p>'],
			['a line as a div', 'First<div>Second</div><div>Third</div>', '<p>First</p><p>Second</p><p>Third</p>'],
			['a line break', '<p>First<br>Second</p>', '<p>First<br />Second</p>'],
			['an empty line', '<div>First</div><div><br></div><div>Second</div>', '<p>First</p><p><br /></p><p>Second</p>'],
			[
				'a line break at the end of a block',
				'<div>a<br></div><div>b</div><ul><li>c<br></li></ul>',
				'<p>a</p><p>b</p><ul><li>c</li></ul>',
			],
			['a line break between blocks', '<div>a</div><br><div>b</div>', '<p>a</p><p><br /></p><p>b</p>'],
			['bold text', '<p><b>a</b> <strong>b</strong></p>', '<p><strong>a</strong> <strong>b</strong></p>'],
			['italic text', '<p><i>a</i> <em>b</em></p>', '<p><i>a</i> <i>b</i></p>'],
			['underlined text', '<p><u>a</u></p>', '<p><u>a</u></p>'],
			['struck through text', '<p><strike>a</strike><s>b</s><del>c</del></p>', '<p><s>a</s><s>b</s><s>c</s></p>'],
			['subscript and superscript', '<p>H<sub>2</sub>O m<sup>2</sup></p>', '<p>H<sub>2</sub>O m<sup>2</sup></p>'],
			[
				'formats as inline styles',
				'<span style="font-weight:bold">a</span><span style="font-style: italic">b</span>' +
					'<span style="text-decoration: underline line-through">c</span><span style="font-weight:700">d</span>',
				'<p><strong>a</strong><i>b</i><u><s>c</s></u><strong>d</strong></p>',
			],
			[
				'subscript and superscript as inline styles',
				'<span style="vertical-align:sub">a</span><span style="vertical-align:super">b</span>',
				'<p><sub>a</sub><sup>b</sup></p>',
			],
			[
				'nested formats',
				'<b style="font-style:italic">a</b><u style="font-style:italic;font-weight:bold">b</u>',
				'<p><strong><i>a</i></strong><u><strong><i>b</i></strong></u></p>',
			],
			['lists', '<ul><li>a</li><li>b</li></ul><ol><li>c</li></ol>', '<ul><li>a</li><li>b</li></ul><ol><li>c</li></ol>'],
			['a nested list', '<ul><li>a<ul><li>b</li></ul></li></ul>', '<ul><li>a<ul><li>b</li></ul></li></ul>'],
			['blocks in a list item', '<ul><li><p>a</p><p>b</p></li></ul>', '<ul><li><p>a</p><p>b</p></li></ul>'],
			[
				'a link',
				'<p><a href="https://example.org/?a=1&amp;b=2">Link</a></p>',
				'<p><a href="https://example.org/?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">Link</a></p>',
			],
			[
				'a table',
				'<table><thead><tr><th>a</th></tr></thead><tbody><tr><td><b>b</b></td></tr></tbody></table>',
				'<figure class="table"><table><thead><tr><th>a</th></tr></thead><tbody><tr><td><strong>b</strong></td></tr></tbody></table></figure>',
			],
			[
				'a link without a protocol',
				'<p><a href="www.example.org">Link</a><a href="//example.org/a">Link</a></p>',
				'<p><a href="https://www.example.org/" target="_blank" rel="noopener noreferrer">Link</a>' +
					'<a href="https://example.org/a" target="_blank" rel="noopener noreferrer">Link</a></p>',
			],
			[
				'a format of a list',
				'<ul style="font-weight:bold"><li>a</li><li>b</li></ul>',
				'<ul><li><strong>a</strong></li><li><strong>b</strong></li></ul>',
			],
			[
				'a format of a list with a nested list next to the items',
				'<ul style="font-weight:bold"><li>a</li><ul><li>b</li></ul></ul>',
				'<ul><li><strong>a</strong></li><ul><li><strong>b</strong></li></ul></ul>',
			],
			[
				'a format of a table and of a row',
				'<table style="color:#af1b1b"><tr style="font-style:italic"><td>a</td><th>b</th></tr></table>',
				'<figure class="table"><table><tbody><tr><td><i><span style="color:#af1b1b">a</span></i></td>' +
					'<th><i><span style="color:#af1b1b">b</span></i></th></tr></tbody></table></figure>',
			],
			[
				'a format of a part of a table',
				'<table><tbody style="font-weight:bold"><tr><td>a</td></tr></tbody></table>',
				'<figure class="table"><table><tbody><tr><td><strong>a</strong></td></tr></tbody></table></figure>',
			],
			[
				'the caption of a table',
				'<table><caption>Cap</caption><tr><td>a</td></tr></table>',
				'<p>Cap</p><figure class="table"><table><tbody><tr><td>a</td></tr></tbody></table></figure>',
			],
			[
				'a table in a figure',
				'<figure class="table"><table><tbody><tr><td>a</td></tr></tbody></table></figure>',
				'<figure class="table"><table><tbody><tr><td>a</td></tr></tbody></table></figure>',
			],
			['a line break before a block', 'a<br><div>b</div>', '<p>a</p><p>b</p>'],
			['an empty line before a block', 'a<br><br><div>b</div>', '<p>a<br />\u00a0</p><p>b</p>'],
			['two empty lines before a block', 'a<br><br><br><div>b</div>', '<p>a<br /><br />\u00a0</p><p>b</p>'],
			['a line break with a style', '<p>a<br style="font-weight:bold">b</p>', '<p>a<br />b</p>'],
			['a horizontal line', '<p>a</p><hr><p>b</p>', '<p>a</p><hr /><p>b</p>'],
			['a quote', '<blockquote>a<div>b</div></blockquote>', '<blockquote><p>a</p><p>b</p></blockquote>'],
			['one heading level', '<h3>a</h3><h3>b</h3>', '<h4>a</h4><h4>b</h4>'],
			['two heading levels', '<h2>a</h2><h1>b</h1><h2>c</h2>', '<h5>a</h5><h4>b</h4><h5>c</h5>'],
			['paragraphs in a heading', '<h1><p>a</p>b<div>c</div></h1>', '<h4>a</h4><h4>b</h4><h4>c</h4>'],
			['special characters', '<p>a &lt; b &amp; c&nbsp;d "e"</p>', '<p>a &lt; b &amp; c\u00a0d "e"</p>'],
			['line breaks between blocks', '<p>a</p>\n<p>b</p>\n', '<p>a</p><p>b</p>'],
			[
				'blocks in a block with a format',
				'<div style="color:#af1b1b"><div>a</div><div>b</div></div>',
				'<p><span style="color:#af1b1b">a</span></p><p><span style="color:#af1b1b">b</span></p>',
			],
			[
				'blocks in inline formats',
				'<b>a<div>b</div><ul><li>c</li></ul></b><a href="https://example.org"><h1>d</h1></a>',
				'<p><strong>a</strong></p><p><strong>b</strong></p><ul><li><strong>c</strong></li></ul>' +
					'<h4><a href="https://example.org/" target="_blank" rel="noopener noreferrer">d</a></h4>',
			],
			[
				'nested blocks in an inline format',
				'<b><blockquote>a<div>b</div></blockquote></b>',
				'<blockquote><p><strong>a</strong></p><p><strong>b</strong></p></blockquote>',
			],
			['a definition list', '<dl><dt>a</dt><dd>b</dd></dl>', '<p>a</p><p>b</p>'],
			[
				'tags with a style that switches off their format',
				'<b style="font-weight:normal"><p>a</p></b><i style="font-style:normal">b</i><s style="text-decoration:none">c</s>',
				'<p>a</p><p>bc</p>',
			],
			['a style with a priority', '<span style="font-weight:bold !important">a</span>', '<p><strong>a</strong></p>'],
			['an empty heading', '<h1><br></h1><h2>a</h2>', '<p><br /></p><h4>a</h4>'],
			[
				'a formula',
				'<p>a <span class="math-tex other">\\( x^2 &lt; y \\)</span></p><span class="other">b</span>',
				'<p>a <span class="math-tex">\\( x^2 &lt; y \\)</span></p><p>b</p>',
			],
		])('should keep %s', (_name, sourceHtml, expectedHtml) => {
			const result = convertBoardImportText(sourceHtml);

			expect(result).toMatchObject({ html: expectedHtml, hasLostFormatting: false });
		});
	});

	describe('when the source has colours', () => {
		it.each([
			[
				'a text colour of the editor',
				'<span style="color:#0d47a1">a</span>',
				'<p><span style="color:#0d47a1">a</span></p>',
			],
			[
				'another text colour to the nearest text colour',
				'<font color="red">a</font><span style="color: rgb(0, 0, 255)">b</span>',
				'<p><span style="color:#af1b1b">a</span><span style="color:#303f9f">b</span></p>',
			],
			[
				'another background colour to the nearest background colour',
				'<span style="background-color:#ffff00">a</span><mark>b</mark><span style="background: #00ff00">c</span>',
				'<p><span style="background-color:#FFECB3">a</span><span style="background-color:#FFECB3">b</span>' +
					'<span style="background-color:#C8E6C9">c</span></p>',
			],
			[
				'a text colour and a background colour',
				'<span style="color:#af1b1b;background-color:#BBDEFB"><b>a</b></span>',
				'<p><span style="color:#af1b1b"><span style="background-color:#BBDEFB"><strong>a</strong></span></span></p>',
			],
			[
				'the colours of text without formatting to no colour',
				'<span style="color:#000000;background-color:#ffffff">a</span><span style="color:rgb(33,33,33)">b</span>' +
					'<span style="background-color:transparent">c</span>',
				'<p>abc</p>',
			],
			[
				'the system colours of text without formatting to no colour',
				'<span style="color:windowtext;background:window">a</span>',
				'<p>a</p>',
			],
			[
				'a transparent colour to the colour that is visible',
				'<span style="background-color:rgba(0,0,255,0.5)">a</span>',
				'<p><span style="background-color:#C5CAE9">a</span></p>',
			],
			[
				'the colours of the parent element to no colour',
				'<span style="color:inherit;background:none">a</span><font color="currentColor">b</font>',
				'<p>ab</p>',
			],
		])('should convert %s', (_name, sourceHtml, expectedHtml) => {
			const result = convertBoardImportText(sourceHtml);

			expect(result).toMatchObject({ html: expectedHtml, hasLostFormatting: false });
		});

		it.each([
			['a grey text colour', '<span style="color:#9e9e9e">a</span>', '<p>a</p>'],
			['a white text colour', '<font color="#ffffff">a</font>', '<p>a</p>'],
			['a grey background colour', '<span style="background-color:#757575">a</span>', '<p>a</p>'],
			['a colour that is not readable', '<span style="color:var(--main)">a</span>', '<p>a</p>'],
			['a text colour that is almost transparent', '<span style="color:rgba(255,0,0,0.1)">a</span>', '<p>a</p>'],
		])('should remove %s and report lost formatting', (_name, sourceHtml, expectedHtml) => {
			const result = convertBoardImportText(sourceHtml);

			expect(result).toMatchObject({ html: expectedHtml, hasLostFormatting: true });
		});
	});

	describe('when the source has formats that the text element does not know', () => {
		it.each([
			['an alignment as a style', '<div style="text-align:center">a</div>', '<p>a</p>'],
			['an alignment as an attribute', '<p align="right">a</p>', '<p>a</p>'],
			['an alignment with a prefix', '<div style="text-align:-webkit-center">a</div>', '<p>a</p>'],
			['a centred block', '<center>a</center>', '<p>a</p>'],
			['a font', '<font face="Comic Sans MS">a</font>', '<p>a</p>'],
			['a font as a style', '<span style="font-family:Arial">a</span>', '<p>a</p>'],
			['a font size', '<font size="7">a</font><big>b</big><small>c</small>', '<p>abc</p>'],
			['a font size as a style', '<span style="font-size:20px">a</span>', '<p>a</p>'],
			['a font as a shorthand style', '<span style="font: bold 14px Arial">a</span>', '<p>a</p>'],
			['a quotation', '<p><q>a</q></p>', '<p>a</p>'],
			['an abbreviation', '<p><abbr title="b">a</abbr></p>', '<p>a</p>'],
			['the start of a numbered list', '<ol start="3"><li>a</li></ol>', '<ol><li>a</li></ol>'],
			['a reversed numbered list', '<ol reversed><li>a</li></ol>', '<ol><li>a</li></ol>'],
			[
				'a format of a list with text next to the items',
				'<ul style="font-weight:bold">a<li>b</li></ul>',
				'<ul>a<li><strong>b</strong></li></ul>',
			],
			[
				'a cell over two columns',
				'<table><tr><td colspan="2">a</td></tr></table>',
				'<figure class="table"><table><tbody><tr><td>a</td></tr></tbody></table></figure>',
			],
			[
				'blocks in a heading',
				'<h2>a<ul><li>b</li></ul>c<blockquote>d</blockquote></h2>',
				'<h4>a</h4><ul><li>b</li></ul><h4>c</h4><blockquote><p>d</p></blockquote>',
			],
			['inline code', '<p>a <code>b</code></p>', '<p>a b</p>'],
			[
				'a code block',
				'<pre>if (a) {\n    b();\n}<br>c<div>d</div></pre>',
				'<p>if (a) {<br />\u00a0\u00a0\u00a0\u00a0b();<br />}<br />c</p><p>d</p>',
			],
			['a code block with a line break at the end', '<pre>a\nb\n</pre>', '<p>a<br />b</p>'],
			[
				'a style of a formula',
				'<span class="math-tex" style="font-size:20px">\\( x \\)</span>',
				'<p><span class="math-tex">\\( x \\)</span></p>',
			],
			['more than two heading levels', '<h1>a</h1><h2>b</h2><h4>c</h4>', '<h4>a</h4><h5>b</h5><h5>c</h5>'],
		])('should keep the text of %s and report lost formatting', (_name, sourceHtml, expectedHtml) => {
			const result = convertBoardImportText(sourceHtml);

			expect(result).toMatchObject({ html: expectedHtml, hasLostFormatting: true });
		});

		it.each([
			['a left alignment', '<div style="text-align:left">a</div>', '<p>a</p>'],
			['a style that changes no format', '<p style="margin:0;line-height:1.5">a</p>', '<p>a</p>'],
			['an element that is not known', '<article><custom-tag>a</custom-tag></article>', '<p>a</p>'],
		])('should not report lost formatting for %s', (_name, sourceHtml, expectedHtml) => {
			const result = convertBoardImportText(sourceHtml);

			expect(result).toMatchObject({ html: expectedHtml, hasLostFormatting: false });
		});
	});

	describe('when the source has content that is not safe', () => {
		it.each([
			['a link without an address', '<a>a</a>', '<p>a</p>'],
			['a script and a style sheet', 'a<script>alert(1)</script><style>p { color: red }</style>', '<p>a</p>'],
			['an event handler', '<p onclick="alert(1)" class="x" id="y">a</p>', '<p>a</p>'],
			[
				'a style that is not a colour',
				'<span style="position:fixed;color:#af1b1b;top:0">a</span>',
				'<p><span style="color:#af1b1b">a</span></p>',
			],
			['an image', '<p>a<img src="https://example.org/a.png" onerror="alert(1)"></p>', '<p>a</p>'],
			[
				'an image next to a block',
				'<p>a</p><img src="https://example.org/a.png"><figure class="image"><img src="https://example.org/a.png"></figure>',
				'<p>a</p>',
			],
			[
				'markup as text',
				'<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>',
				'<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>',
			],
		])('should remove %s', (_name, sourceHtml, expectedHtml) => {
			const result = convertBoardImportText(sourceHtml);

			expect(result).toMatchObject({ html: expectedHtml, hasLostFormatting: false });
		});
	});

	describe('when the source has links that the board must not get', () => {
		it.each([
			['a link with a script', '<a href="javascript:alert(1)">a</a>', '<p>a</p>'],
			['a link with another protocol', '<a href="tel:+4930123">a</a>', '<p>a</p>'],
			['a link without a complete address', '<a href="https://">a</a><a href="/path">b</a>', '<p>ab</p>'],
			['a link but keep its format', '<a href="/path" style="font-weight:bold">a</a>', '<p><strong>a</strong></p>'],
		])('should remove %s and report lost formatting', (_name, sourceHtml, expectedHtml) => {
			const result = convertBoardImportText(sourceHtml);

			expect(result).toMatchObject({ html: expectedHtml, hasLostFormatting: true });
		});
	});

	describe('when the source has text that is hidden until a click', () => {
		it.each([
			['a block that opens', '<details><summary>a</summary><p>b</p></details><p>c</p>', '<p>a</p><p>b</p><p>c</p>'],
			['a hidden element in a line', '<p>a <span hidden>b</span> c</p>', '<p>a b c</p>'],
		])(
			'should keep the text of %s and report hidden content, but no lost formatting',
			(_name, sourceHtml, expectedHtml) => {
				const result = convertBoardImportText(sourceHtml);

				expect(result).toMatchObject({ html: expectedHtml, hasHiddenContent: true, hasLostFormatting: false });
			}
		);
	});

	describe('when the source has a link to another card of the source board', () => {
		it('should keep the text and report the link, but no lost formatting', () => {
			const result = convertBoardImportText(
				`<p>See <a href="#box" ${INTERMEDIATE_CARD_REFERENCE_ATTRIBUTE}>the box</a></p>`
			);

			expect(result).toMatchObject({
				html: '<p>See the box</p>',
				hasInternalLink: true,
				hasLostFormatting: false,
			});
		});
	});

	describe('when the source has a link to a place in the page that is not a card', () => {
		it.each(['#', '#top', '#heading=h.abc'])('should report the link %j as lost formatting', (href) => {
			const result = convertBoardImportText(`<p>See <a href="${href}">the heading</a></p>`);

			expect(result).toMatchObject({
				html: '<p>See the heading</p>',
				hasInternalLink: false,
				hasLostFormatting: true,
			});
		});
	});

	describe('when the source has media in the text', () => {
		it.each([
			['an image', '<p>a<img src="https://example.org/a.png"></p>'],
			['a picture', '<p>a</p><picture><source srcset="https://example.org/a.webp"></picture>'],
			['an embedded page', '<p>a</p><iframe src="https://example.org"></iframe>'],
			[
				'an embedded object',
				'<p>a</p><object data="https://example.org/a.swf"></object><embed src="https://example.org">',
			],
			['a video', '<p>a</p><video src="https://example.org/a.mp4">b</video>'],
			['an audio', '<p>a</p><audio src="https://example.org/a.mp3"></audio>'],
		])('should remove %s and report media', (_name, sourceHtml) => {
			const result = convertBoardImportText(sourceHtml);

			expect(result).toMatchObject({ html: '<p>a</p>', hasMedia: true });
		});
	});

	describe('when the source has only text with formats of the text element', () => {
		it('should report nothing', () => {
			const result = convertBoardImportText('<p>a <a href="https://example.org">b</a></p>');

			expect(result).toMatchObject({
				hasLostFormatting: false,
				hasHiddenContent: false,
				hasInternalLink: false,
				hasMedia: false,
			});
		});
	});

	describe('when the source has blocks without text', () => {
		it.each([
			[
				'an empty table',
				'<table><tr><td></td><td></td></tr></table>',
				'<figure class="table"><table><tbody><tr><td></td><td></td></tr></tbody></table></figure>',
			],
			['a horizontal line', '<hr>', '<hr />'],
		])('should keep %s', (_name, sourceHtml, expectedHtml) => {
			const result = convertBoardImportText(sourceHtml);

			expect(result).toMatchObject({ html: expectedHtml, hasLostFormatting: false });
		});
	});

	describe('when the source has no text', () => {
		it.each([
			['is empty', ''],
			['has only spaces', ' \n&nbsp; '],
			['has only empty blocks', '<div><br></div><p></p><ul><li> </li></ul><h1></h1>'],
			['has only an image', '<p><img src="https://example.org/a.png"></p>'],
		])('should give no HTML when the source %s', (_name, sourceHtml) => {
			const result = convertBoardImportText(sourceHtml);

			expect(result.html).toBe('');
		});
	});

	describe('when the server sanitizes the result', () => {
		const setup = () => {
			const sourceHtml =
				'Left<div style="text-align:right">Right</div><h1>H1</h1><h2>H2</h2><h6><ul><li>ul</li></ul></h6>' +
				'<p><font color="red" size="7">a</font> <span style="background:yellow">b</span> <a href="https://example.org">c</a></p>' +
				'<table><tr><td>d</td></tr></table><blockquote>e</blockquote><pre>f\ng</pre><hr>';

			return { sourceHtml };
		};

		it('should have nothing that the server removes', () => {
			const { sourceHtml } = setup();

			const result = convertBoardImportText(sourceHtml);

			const sanitizedHtml = sanitizeRichText(result.html, InputFormat.RICH_TEXT_CK5);
			expect(sanitizedHtml).toBe(result.html);
		});
	});
});
