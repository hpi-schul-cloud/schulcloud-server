import { sanitizeRichText } from '@shared/controller/transformer';
import { InputFormat } from '@shared/domain/types';
import { convertBoardImportText } from './board-import-text-converter';

describe(convertBoardImportText.name, () => {
	describe('when the source has formats that the text element knows', () => {
		it.each([
			['a paragraph', '<p>Text</p>', '<p>Text</p>'],
			['text without a block', 'Text', '<p>Text</p>'],
			['a line as a div', 'First<div>Second</div><div>Third</div>', '<p>First</p><p>Second</p><p>Third</p>'],
			['a line break', '<p>First<br>Second</p>', '<p>First<br>Second</p>'],
			['an empty line', '<div>First</div><div><br></div><div>Second</div>', '<p>First</p><p>&nbsp;</p><p>Second</p>'],
			['bold text', '<p><b>a</b> <strong>b</strong></p>', '<p><strong>a</strong> <strong>b</strong></p>'],
			['italic text', '<p><i>a</i> <em>b</em></p>', '<p><i>a</i> <i>b</i></p>'],
			['underlined text', '<p><u>a</u></p>', '<p><u>a</u></p>'],
			['struck through text', '<p><strike>a</strike><s>b</s><del>c</del></p>', '<p><s>abc</s></p>'],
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
				'a format that an inline style removes',
				'<b style="font-weight:normal">a <i style="font-style:normal">b</i></b>',
				'<p>a b</p>',
			],
			[
				'nested formats',
				'<b style="font-style:italic">a</b><u style="font-style:italic;font-weight:bold">b</u>',
				'<p><strong><i>a</i></strong><strong><i><u>b</u></i></strong></p>',
			],
			['lists', '<ul><li>a</li><li>b</li></ul><ol><li>c</li></ol>', '<ul><li>a</li><li>b</li></ul><ol><li>c</li></ol>'],
			[
				'a nested list in an item and next to an item',
				'<ul><li>a<ul><li>b</li></ul></li><ol><li>c</li></ol></ul>',
				'<ul><li>a<ul><li>b</li></ul><ol><li>c</li></ol></li></ul>',
			],
			['blocks in a list item', '<ul><li><p>a</p><p>b</p></li></ul>', '<ul><li>a<br>b</li></ul>'],
			[
				'a link',
				'<p><a href="https://example.org/?a=1&amp;b=2">Link</a></p>',
				'<p><a href="https://example.org/?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">Link</a></p>',
			],
			[
				'a table',
				'<table><thead><tr><th>a</th></tr></thead><tr><td><b>b</b></td></tr></table>',
				'<figure class="table"><table><tbody><tr><th>a</th></tr><tr><td><strong>b</strong></td></tr></tbody></table></figure>',
			],
			[
				'a link without a protocol',
				'<p><a href="www.example.org">Link</a></p>',
				'<p><a href="https://www.example.org/" target="_blank" rel="noopener noreferrer">Link</a></p>',
			],
			['a horizontal line', '<p>a</p><hr><p>b</p>', '<p>a</p><hr><p>b</p>'],
			['a quote', '<blockquote>a<div>b</div></blockquote>', '<blockquote><p>a</p><p>b</p></blockquote>'],
			['one heading level', '<h3>a</h3><h3>b</h3>', '<h4>a</h4><h4>b</h4>'],
			['two heading levels', '<h2>a</h2><h1>b</h1><h2>c</h2>', '<h5>a</h5><h4>b</h4><h5>c</h5>'],
			['blocks in a heading', '<h2>a<ul><li>b</li></ul><div>c</div></h2>', '<h4>a</h4><ul><li>b</li></ul><h4>c</h4>'],
			['special characters', '<p>a &lt; b &amp; c&nbsp;d "e"</p>', '<p>a &lt; b &amp; c&nbsp;d &quot;e&quot;</p>'],
			[
				'spaces and line breaks of the markup',
				'<p>\n\ta   b\n</p>\n<p> c <b> d</b></p>',
				'<p>a b</p><p>c <strong>d</strong></p>',
			],
		])('should keep %s', (_name, sourceHtml, expectedHtml) => {
			const result = convertBoardImportText(sourceHtml);

			expect(result).toEqual({ html: expectedHtml, hasLostFormatting: false });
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
				'<p><span style="background-color:#FFECB3">ab</span><span style="background-color:#C8E6C9">c</span></p>',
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
				'a dark colour in a text with a colour to no colour',
				'<span style="color:#0d47a1">a<span style="color:black">b</span></span>',
				'<p><span style="color:#0d47a1">a</span>b</p>',
			],
		])('should convert %s', (_name, sourceHtml, expectedHtml) => {
			const result = convertBoardImportText(sourceHtml);

			expect(result).toEqual({ html: expectedHtml, hasLostFormatting: false });
		});

		it.each([
			['a grey text colour', '<span style="color:#9e9e9e">a</span>'],
			['a white text colour', '<font color="#ffffff">a</font>'],
			['a grey background colour', '<span style="background-color:#757575">a</span>'],
			['a colour that is not readable', '<span style="color:var(--main)">a</span>'],
		])('should remove %s and report lost formatting', (_name, sourceHtml) => {
			const result = convertBoardImportText(sourceHtml);

			expect(result).toEqual({ html: '<p>a</p>', hasLostFormatting: true });
		});
	});

	describe('when the source has formats that the text element does not know', () => {
		it.each([
			['an alignment as a style', '<div style="text-align:center">a</div>', '<p>a</p>'],
			['an alignment as an attribute', '<p align="right">a</p>', '<p>a</p>'],
			['a centred block', '<center>a</center>', '<p>a</p>'],
			['a font', '<font face="Comic Sans MS">a</font>', '<p>a</p>'],
			['a font as a style', '<span style="font-family:Arial">a</span>', '<p>a</p>'],
			['a font size', '<font size="7">a</font><big>b</big><small>c</small>', '<p>abc</p>'],
			['a font size as a style', '<span style="font-size:20px">a</span>', '<p>a</p>'],
			['inline code', '<p>a <code>b</code></p>', '<p>a b</p>'],
			[
				'a code block',
				'<pre>if (a) {\n    b();\n}<br>c<div>d</div></pre>',
				'<p>if (a) {<br>&nbsp;&nbsp;&nbsp;&nbsp;b();<br>}<br>c</p><p>d</p>',
			],
			['more than two heading levels', '<h1>a</h1><h2>b</h2><h4>c</h4>', '<h4>a</h4><h5>b</h5><h5>c</h5>'],
			['a heading in a list item', '<ul><li><h2>a</h2>b</li></ul>', '<ul><li>a<br>b</li></ul>'],
			[
				'a quote in a table',
				'<table><tr><td><blockquote>a</blockquote></td></tr></table>',
				'<figure class="table"><table><tbody><tr><td>a</td></tr></tbody></table></figure>',
			],
		])('should keep the text of %s and report lost formatting', (_name, sourceHtml, expectedHtml) => {
			const result = convertBoardImportText(sourceHtml);

			expect(result).toEqual({ html: expectedHtml, hasLostFormatting: true });
		});

		it.each([
			['a left alignment', '<div style="text-align:left">a</div>', '<p>a</p>'],
			['a style that changes no format', '<p style="margin:0;line-height:1.5">a</p>', '<p>a</p>'],
			['an element that is not known', '<article><custom-tag>a</custom-tag></article>', '<p>a</p>'],
		])('should not report lost formatting for %s', (_name, sourceHtml, expectedHtml) => {
			const result = convertBoardImportText(sourceHtml);

			expect(result).toEqual({ html: expectedHtml, hasLostFormatting: false });
		});
	});

	describe('when the source has content that is not safe', () => {
		it.each([
			['a link with a script', '<a href="javascript:alert(1)">a</a>', '<p>a</p>'],
			['a link without a complete address', '<a href="https://">a</a><a href="/path">b</a><a>c</a>', '<p>abc</p>'],
			['a script and a style sheet', 'a<script>alert(1)</script><style>p { color: red }</style>', '<p>a</p>'],
			['an event handler', '<p onclick="alert(1)" class="x" id="y">a</p>', '<p>a</p>'],
			[
				'a style that is not a colour',
				'<span style="position:fixed;color:#af1b1b;top:0">a</span>',
				'<p><span style="color:#af1b1b">a</span></p>',
			],
			['an image', '<p>a<img src="https://example.org/a.png" onerror="alert(1)"></p>', '<p>a</p>'],
			[
				'markup as text',
				'<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>',
				'<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>',
			],
		])('should remove %s', (_name, sourceHtml, expectedHtml) => {
			const result = convertBoardImportText(sourceHtml);

			expect(result).toEqual({ html: expectedHtml, hasLostFormatting: false });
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
			// The sanitizer writes these three in another way. That changes no content.
			const normalize = (html: string): string =>
				html.replaceAll('<br />', '<br>').replaceAll('<hr />', '<hr>').replaceAll(' ', '&nbsp;');

			return { sourceHtml, normalize };
		};

		it('should have nothing that the server removes', () => {
			const { sourceHtml, normalize } = setup();

			const result = convertBoardImportText(sourceHtml);

			const sanitizedHtml = sanitizeRichText(result.html, InputFormat.RICH_TEXT_CK5);
			expect(normalize(sanitizedHtml)).toBe(result.html);
		});
	});
});
