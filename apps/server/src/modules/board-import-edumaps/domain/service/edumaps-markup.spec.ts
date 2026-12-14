import { convertEdumapsMarkup } from './edumaps-markup';

describe(convertEdumapsMarkup.name, () => {
	describe('when the lines have no content', () => {
		it.each([[[]], [['']], [['', '  ', '']]])('should give an empty text for %j', (lines) => {
			const result = convertEdumapsMarkup(lines);

			expect(result).toBe('');
		});
	});

	describe('when the lines are text without markup', () => {
		const setup = () => {
			const lines = ['First line', 'Second line', '', '', '  Next paragraph  '];
			const expectedHtml = '<p>First line<br>Second line</p><p>Next paragraph</p>';

			return { lines, expectedHtml };
		};

		it('should give a paragraph for each block of lines and a line break for each line', () => {
			const { lines, expectedHtml } = setup();

			const result = convertEdumapsMarkup(lines);

			expect(result).toBe(expectedHtml);
		});
	});

	describe('when a line has the markup of a block', () => {
		it.each([
			[['# Title'], '<h1>Title</h1>'],
			[['## Title'], '<h2>Title</h2>'],
			[['### Title'], '<h3>Title</h3>'],
			[['Text', '# Title', 'Text'], '<p>Text</p><h1>Title</h1><p>Text</p>'],
			[['---'], '<hr>'],
			[['- One', '- Two'], '<ul><li>One</li><li>Two</li></ul>'],
			[['-- One', '-- Two'], '<ol><li>One</li><li>Two</li></ol>'],
			[['- One', '', '- Two'], '<ul><li>One</li></ul><ul><li>Two</li></ul>'],
			[['- One', '-- Two'], '<ul><li>One</li></ul><ol><li>Two</li></ol>'],
			[['> One', '> Two'], '<blockquote><p>One<br>Two</p></blockquote>'],
			[
				['>>>', 'One', '', '- Two', '<<<', 'Three'],
				'<blockquote><p>One</p><ul><li>Two</li></ul></blockquote><p>Three</p>',
			],
			[
				['||| Head 1 | Head 2', '|| A1 | A2', '|| B1 | B2 |'],
				'<table><thead><tr><th>Head 1</th><th>Head 2</th></tr></thead>' +
					'<tbody><tr><td>A1</td><td>A2</td></tr><tr><td>B1</td><td>B2</td></tr></tbody></table>',
			],
			[['|| A1 | A2'], '<table><tbody><tr><td>A1</td><td>A2</td></tr></tbody></table>'],
			[
				['```', '**no** <markup>', '', '  indented', '```'],
				'<pre><code>**no** &lt;markup&gt;\n\n  indented</code></pre>',
			],
			[['?? Hidden', 'text', '', 'Visible'], '<details><p>Hidden<br>text</p></details><p>Visible</p>'],
			[['??? Hidden'], '<details><p>Hidden</p></details>'],
			[['?? Hidden', '// answer is 42', 'text'], '<details><p>Hidden<br>text</p></details>'],
			[['>! Hidden'], '<details><p>Hidden</p></details>'],
		])('should convert %j', (lines, expectedHtml) => {
			const result = convertEdumapsMarkup(lines);

			expect(result).toBe(expectedHtml);
		});
	});

	describe('when a line has the markup of text', () => {
		it.each([
			['**bold**', '<strong>bold</strong>'],
			['**bold **text', '<strong>bold </strong>text'],
			['*italic*', '<em>italic</em>'],
			['***both***', '<strong><em>both</em></strong>'],
			['++underlined++', '<u>underlined</u>'],
			['~~struck~~', '<s>struck</s>'],
			['==marked==', '<mark>marked</mark>'],
			['`**code**`', '<code>**code**</code>'],
			['A --> B', 'A → B'],
			['{a link}{https://example.com/?a=1&b=2}', '<a href="https://example.com/?a=1&amp;b=2">a link</a>'],
			['{**a** link}{https://example.com}', '<a href="https://example.com"><strong>a</strong> link</a>'],
			['{#Button}{https://example.com}', '<a href="https://example.com">Button</a>'],
			['{Mail}{mailto:a@example.com}', '<a href="mailto:a@example.com">Mail</a>'],
			['{red}{#F00}', '<span style="color:#F00">red</span>'],
			['{red}{#B12C21}', '<span style="color:#B12C21">red</span>'],
			['{green}{#2ECC40#}', '<span style="background-color:#2ECC40">green</span>'],
			['{large}{big}', '<big>large</big>'],
			['{little}{small}', '<small>little</small>'],
			['{little}{tiny}', '<small>little</small>'],
			['Equation: \\( a^x *b* \\)', 'Equation: <span class="math-tex">\\( a^x *b* \\)</span>'],
			['$$ a^2 * b^2 < c $$', '<span class="math-tex">\\[ a^2 * b^2 &lt; c \\]</span>'],
			['{red}{#F00 big}', '<span style="color:#F00"><big>red</big></span>'],
			[
				'{{red link}{#F00}}{https://example.com}',
				'<a href="https://example.com"><span style="color:#F00">red link</span></a>',
			],
		])('should convert %j', (line, expectedText) => {
			const result = convertEdumapsMarkup([line]);

			expect(result).toBe(`<p>${expectedText}</p>`);
		});
	});

	describe('when a line has markup that a board does not have', () => {
		it.each([
			['[Text]{My tooltip}', '<abbr>Text (My tooltip)</abbr>'],
			['a &&msg:Popup!&& b', 'a <span hidden>Popup!</span> b'],
			['<audio-de>Read aloud</audio>', 'Read aloud'],
			['{To the box}{!#anchor}', '<a href="#anchor" data-card-reference>To the box</a>'],
			['{To the box}{!#"><b>}', '<a href="#&quot;&gt;&lt;b&gt;" data-card-reference>To the box</a>'],
			['#topic of the box', '#topic of the box'],
		])('should convert %j', (line, expectedText) => {
			const result = convertEdumapsMarkup([line]);

			expect(result).toBe(`<p>${expectedText}</p>`);
		});
	});

	describe('when a line is only for the editors of the map or has no visible content', () => {
		it.each([
			[['// Note for editors'], ''],
			[['Text', '// Note for editors', 'More text'], '<p>Text</p><p>More text</p>'],
			[['!#anchor'], ''],
		])('should leave out the line of %j', (lines, expectedHtml) => {
			const result = convertEdumapsMarkup(lines);

			expect(result).toBe(expectedHtml);
		});
	});

	describe('when a line has markup that is not known or not complete', () => {
		it.each([
			['1. Entry', '1. Entry'],
			['#### Title', '#### Title'],
			['2 * 3 * 4', '2 * 3 * 4'],
			['**not closed', '**not closed'],
			['{text}{unknown}', '{text}{unknown}'],
			['{text}{constructor}', '{text}{constructor}'],
			['{text}{__proto__}', '{text}{__proto__}'],
			['{see `code`}{unknown}', '{see <code>code</code>}{unknown}'],
			['{{red}{#F00}}{unknown}', '{<span style="color:#F00">red</span>}{unknown}'],
			['{text}{#F00 unknown}', '{text}{#F00 unknown}'],
			['{text}{#12345}', '{text}{#12345}'],
			['{text}', '{text}'],
			['[Text]', '[Text]'],
			['&&other:value&&', '&amp;&amp;other:value&amp;&amp;'],
			['| A | B |', '| A | B |'],
		])('should keep %j as text', (line, expectedText) => {
			const result = convertEdumapsMarkup([line]);

			expect(result).toBe(`<p>${expectedText}</p>`);
		});

		it.each([
			[['```', 'not closed'], '<p>```<br>not closed</p>'],
			[['>>>', 'not closed'], '<blockquote><p>&gt;&gt;</p></blockquote><p>not closed</p>'],
			[
				['>>>', 'not closed', '>>>', 'not closed'],
				'<blockquote><p>&gt;&gt;</p></blockquote><p>not closed</p><blockquote><p>&gt;&gt;</p></blockquote><p>not closed</p>',
			],
		])('should not throw for %j', (lines, expectedHtml) => {
			const result = convertEdumapsMarkup(lines);

			expect(result).toBe(expectedHtml);
		});
	});

	describe('when the lines have HTML or a harmful address', () => {
		it.each([
			['<script>alert(1)</script>', '&lt;script&gt;alert(1)&lt;/script&gt;'],
			['<b onclick="alert(1)">Tom & Jerry</b>', '&lt;b onclick=&quot;alert(1)&quot;&gt;Tom &amp; Jerry&lt;/b&gt;'],
			['**<i>bold</i>**', '<strong>&lt;i&gt;bold&lt;/i&gt;</strong>'],
			['`<script>`', '<code>&lt;script&gt;</code>'],
			['{<img src=x>}{https://example.com}', '<a href="https://example.com">&lt;img src=x&gt;</a>'],
			['{link}{javascript:alert(1)}', '{link}{javascript:alert(1)}'],
			[
				'{link}{https://example.com/"onmouseover="alert(1)}',
				'<a href="https://example.com/&quot;onmouseover=&quot;alert(1)">link</a>',
			],
			['{x}{#F00;background:url(//example.com)}', '{x}{#F00;background:url(//example.com)}'],
			['[<b>]{<i>}', '<abbr>&lt;b&gt; (&lt;i&gt;)</abbr>'],
			['a 0 b', 'a 0 b'],
		])('should mask %j', (line, expectedText) => {
			const result = convertEdumapsMarkup([line]);

			expect(result).toBe(`<p>${expectedText}</p>`);
		});

		it('should mask HTML in the cells of a table, in a list and in a heading', () => {
			const result = convertEdumapsMarkup(['|| <td> | A', '- <li>', '# <h1>']);

			expect(result).toBe(
				'<table><tbody><tr><td>&lt;td&gt;</td><td>A</td></tr></tbody></table><ul><li>&lt;li&gt;</li></ul><h1>&lt;h1&gt;</h1>'
			);
		});
	});

	describe('when the lines are long', () => {
		it('should not shorten the text', () => {
			const line = 'word '.repeat(2400).trim();

			const result = convertEdumapsMarkup([line]);

			expect(result).toBe(`<p>${line}</p>`);
		});
	});
});
