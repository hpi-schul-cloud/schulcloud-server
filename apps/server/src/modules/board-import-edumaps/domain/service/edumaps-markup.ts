import { INTERMEDIATE_CARD_REFERENCE_ATTRIBUTE } from '@modules/board-import';
import { escape } from 'lodash';

export const EDUMAPS_CODE_FENCE = '```';
const BLOCK_QUOTE_START = '>>>';
const BLOCK_QUOTE_END = '<<<';
const DIVIDER = '---';
const HEADING = /^(#{1,3}) +(\S.*)$/;
const BULLET_ITEM = /^- +(\S.*)$/;
const NUMBERED_ITEM = /^-- +(\S.*)$/;
const QUOTE_LINE = /^> ?(.*)$/;
const HEADER_ROW = /^\|\|\|(.*)$/;
const ROW = /^\|\|(.*)$/;
// The paragraph that starts with one of these marks is hidden in Edumaps until a click.
const SPOILER = /^(?:\?{2,3}|>!) +(\S.*)$/;
// A line for the editors of the map only.
const EDITOR_NOTE = '//';
const ANCHOR = /^!#\S+$/;

const INLINE_CODE = /`([^`]+)`/g;
const FORMULA = /\\\((?:(?!\\\().)+?\\\)|\$\$.+?\$\$/g;
const DISPLAY_FORMULA_MARK = '$$';
const READ_ALOUD = /<audio-[a-z]{2,3}>((?:(?!<audio-).)*?)<\/audio>/g;
const POPUP = /&&msg:(.*?)&&/g;
const TOOLTIP = /\[([^[\]]+)\]\{([^{}]+)\}/g;
const BRACE_PAIR = /\{([^{}]*)\}\{([^{}]*)\}/g;
const LINK_ADDRESS = /^(https?:\/\/|mailto:)\S+$/i;
const TEXT_COLOR = /^#(?:[\da-f]{3}|[\da-f]{6})$/i;
const BACKGROUND_COLOR = /^(#(?:[\da-f]{3}|[\da-f]{6}))#$/i;
const SIZE_TAGS = new Map([
	['big', 'big'],
	['small', 'small'],
	['tiny', 'small'],
]);
const BUTTON_MARK = '#';
// Braces in braces need one pass for each level.
const BRACE_PASSES = 3;
const ARROW = / --&gt; /g;

// A character of the private use area, which is removed from the content. Thus it marks the places of HTML that
// the next steps must not change.
const MARK = '\uE000';
const MARKED_PLACE = /\uE000(\d+)\uE000/g;

// True when a line has text that Edumaps reads aloud. The check does not leave out the lines of a code block.
export const hasEdumapsReadAloud = (lines: string[]): boolean => lines.some((line) => line.search(READ_ALOUD) !== -1);

export const isEdumapsEditorNote = (line: string): boolean => line.trim().startsWith(EDITOR_NOTE);

// When a search for an end line fails, each later search for it fails also. Thus content with many start lines
// and no end line is not searched again for each start line. Each caller keeps its own set of missing ends.
export const findEdumapsLineAfter = (
	lines: string[],
	index: number,
	end: string | RegExp,
	missingEnds: Set<string | RegExp>
): number => {
	if (missingEnds.has(end)) {
		return -1;
	}
	for (let lineIndex = index + 1; lineIndex < lines.length; lineIndex += 1) {
		const line = lines[lineIndex].trim();
		if (typeof end === 'string' ? line === end : end.test(line)) {
			return lineIndex;
		}
	}
	missingEnds.add(end);

	return -1;
};

// The editor of the board reads only the marks \( \) and \[ \] of a formula.
const toTex = (formula: string): string => {
	const tex = formula.startsWith(DISPLAY_FORMULA_MARK)
		? `\\[${formula.slice(DISPLAY_FORMULA_MARK.length, -DISPLAY_FORMULA_MARK.length)}\\]`
		: formula;

	return tex;
};

interface Format {
	pattern: RegExp;
	tag: string;
}

// Bold is before italic, because its mark contains the mark of italic. Edumaps permits a space before the end of
// bold text. Italic text must not start or end with a space, so that a single asterisk in a text stays.
const FORMATS: Format[] = [
	{ pattern: /\*\*(.+?)\*\*/g, tag: 'strong' },
	{ pattern: /\*([^\s*](?:[^*]*[^\s*])?)\*/g, tag: 'em' },
	{ pattern: /~~(.+?)~~/g, tag: 's' },
	{ pattern: /==(.+?)==/g, tag: 'mark' },
	{ pattern: /\+\+(.+?)\+\+/g, tag: 'u' },
];

const BOLD_AND_ITALIC = /\*{3}([^\s*](?:[^*]*[^\s*])?)\*{3}/g;

class InlineMarkup {
	private readonly places: string[] = [];

	public convert(source: string): string {
		let text = source.replaceAll(MARK, '');
		text = text.replace(INLINE_CODE, (_match, code: string) => this.keep(`<code>${escape(code)}</code>`));
		// The formula keeps marks that the board editor reads (toTex). Its content is not markup.
		text = text.replace(FORMULA, (formula) => this.keep(`<span class="math-tex">${escape(toTex(formula))}</span>`));
		text = text.replace(READ_ALOUD, '$1');
		// A reader sees the message only after a click.
		text = text.replace(POPUP, (_match, message: string) => this.wrap(message, [['<span hidden>', '</span>']]));
		// The text of the tooltip stays in brackets, so that no reader loses it.
		text = text.replace(TOOLTIP, (_match, label: string, tooltip: string) =>
			this.wrap(`${label} (${tooltip})`, [['<abbr>', '</abbr>']])
		);
		for (let pass = 0; pass < BRACE_PASSES; pass += 1) {
			text = text.replace(BRACE_PAIR, (match, content: string, argument: string) =>
				this.convertBracePair(match, content, argument)
			);
		}
		// HTML is visible text in Edumaps.
		text = escape(text);
		text = text.replace(BOLD_AND_ITALIC, '<strong><em>$1</em></strong>');
		for (const { pattern, tag } of FORMATS) {
			text = text.replace(pattern, `<${tag}>$1</${tag}>`);
		}
		text = text.replaceAll(ARROW, ' → ');
		const html = this.restorePlaces(text);

		return html;
	}

	// A kept place can contain the marks of earlier places, for example in a brace pair that stays as text.
	private keep(html: string): string {
		this.places.push(this.restorePlaces(html));
		const place = `${MARK}${this.places.length - 1}${MARK}`;

		return place;
	}

	private restorePlaces(text: string): string {
		const restoredText = text.replace(MARKED_PLACE, (_match, index: string) => this.places[Number(index)]);

		return restoredText;
	}

	private wrap(content: string, tags: string[][]): string {
		const opening = tags.map(([open]) => open).join('');
		const closing = tags
			.map(([, close]) => close)
			.reverse()
			.join('');
		const wrapped = `${this.keep(opening)}${content}${this.keep(closing)}`;

		return wrapped;
	}

	// {Text}{argument} is a link, a reference to an anchor or text with a colour and a size.
	private convertBracePair(match: string, content: string, argument: string): string {
		const trimmedArgument = argument.trim();
		if (LINK_ADDRESS.test(trimmedArgument)) {
			const label = content.startsWith(BUTTON_MARK) ? content.slice(BUTTON_MARK.length) : content;

			const link = this.wrap(label, [[`<a href="${escape(trimmedArgument)}">`, '</a>']]);

			return link;
		}
		// The target of the reference is a box of the source board.
		if (ANCHOR.test(trimmedArgument)) {
			const reference = this.wrap(content, [
				[`<a href="${escape(trimmedArgument.slice(1))}" ${INTERMEDIATE_CARD_REFERENCE_ATTRIBUTE}>`, '</a>'],
			]);

			return reference;
		}

		const tags: string[][] = [];
		for (const style of trimmedArgument.split(/\s+/)) {
			const styleTags = this.toStyleTags(style);
			if (styleTags === undefined) {
				const unknownMarkup = this.keep(escape(match));

				return unknownMarkup;
			}
			tags.push(styleTags);
		}
		const styledText = this.wrap(content, tags);

		return styledText;
	}

	private toStyleTags(style: string): string[] | undefined {
		if (TEXT_COLOR.test(style)) {
			const colorTags = [`<span style="color:${style}">`, '</span>'];

			return colorTags;
		}
		const backgroundColor = BACKGROUND_COLOR.exec(style)?.[1];
		if (backgroundColor !== undefined) {
			const backgroundColorTags = [`<span style="background-color:${backgroundColor}">`, '</span>'];

			return backgroundColorTags;
		}
		const sizeTag = SIZE_TAGS.get(style.toLowerCase());
		const tags = sizeTag === undefined ? undefined : [`<${sizeTag}>`, `</${sizeTag}>`];

		return tags;
	}
}

const convertInline = (text: string): string => new InlineMarkup().convert(text.trim());

const toParagraph = (lines: string[]): string => `<p>${lines.map(convertInline).join('<br>')}</p>`;

const toList = (tag: string, items: string[]): string => {
	const listItems = items.map((item) => `<li>${convertInline(item)}</li>`);
	const list = `<${tag}>${listItems.join('')}</${tag}>`;

	return list;
};

const toCells = (row: string): string[] => {
	const cells = row.split('|');
	if (cells.length > 1 && cells.at(-1)?.trim() === '') {
		cells.pop();
	}

	return cells;
};

const toRow = (row: string, cellTag: string): string => {
	const cells = toCells(row).map((cell) => `<${cellTag}>${convertInline(cell)}</${cellTag}>`);
	const tableRow = `<tr>${cells.join('')}</tr>`;

	return tableRow;
};

export interface EdumapsBlock {
	html: string;
	// The index of the line where the block starts.
	firstLine: number;
}

class BlockMarkup {
	private readonly blocks: EdumapsBlock[] = [];

	private paragraph: string[] = [];

	private paragraphStart = 0;

	private blockStart = 0;

	private index = 0;

	private readonly missingEnds = new Set<string | RegExp>();

	constructor(private readonly lines: string[]) {}

	public convert(): EdumapsBlock[] {
		while (this.index < this.lines.length) {
			this.convertNextBlock();
		}
		this.endParagraph();

		return this.blocks;
	}

	private convertNextBlock(): void {
		this.blockStart = this.index;
		const line = this.lines[this.index].trim();
		const heading = HEADING.exec(line);

		if (
			line === EDUMAPS_CODE_FENCE &&
			findEdumapsLineAfter(this.lines, this.index, EDUMAPS_CODE_FENCE, this.missingEnds) !== -1
		) {
			const code = this.takeUntil(EDUMAPS_CODE_FENCE).map((codeLine) => escape(codeLine));
			this.add(`<pre><code>${code.join('\n')}</code></pre>`);
		} else if (
			line === BLOCK_QUOTE_START &&
			findEdumapsLineAfter(this.lines, this.index, BLOCK_QUOTE_END, this.missingEnds) !== -1
		) {
			this.add(`<blockquote>${convertEdumapsMarkup(this.takeUntil(BLOCK_QUOTE_END))}</blockquote>`);
		} else if (line === '' || isEdumapsEditorNote(line) || ANCHOR.test(line)) {
			this.endParagraph();
			this.index += 1;
		} else if (line === DIVIDER) {
			this.add('<hr>');
			this.index += 1;
		} else if (heading) {
			this.add(`<h${heading[1].length}>${convertInline(heading[2])}</h${heading[1].length}>`);
			this.index += 1;
		} else if (NUMBERED_ITEM.test(line)) {
			this.add(toList('ol', this.takeWhile(NUMBERED_ITEM)));
		} else if (BULLET_ITEM.test(line)) {
			this.add(toList('ul', this.takeWhile(BULLET_ITEM)));
		} else if (ROW.test(line)) {
			this.add(this.takeTable());
		} else if (SPOILER.test(line)) {
			this.add(`<details>${this.takeSpoiler()}</details>`);
		} else if (QUOTE_LINE.test(line)) {
			this.add(`<blockquote>${toParagraph(this.takeWhile(QUOTE_LINE))}</blockquote>`);
		} else {
			if (this.paragraph.length === 0) {
				this.paragraphStart = this.index;
			}
			this.paragraph.push(line);
			this.index += 1;
		}
	}

	private add(html: string): void {
		this.endParagraph();
		this.blocks.push({ html, firstLine: this.blockStart });
	}

	private endParagraph(): void {
		if (this.paragraph.length > 0) {
			this.blocks.push({ html: toParagraph(this.paragraph), firstLine: this.paragraphStart });
			this.paragraph = [];
		}
	}

	// Gives the lines between the current line and the end line, and goes to the line after the end line.
	private takeUntil(end: string): string[] {
		const endIndex = findEdumapsLineAfter(this.lines, this.index, end, this.missingEnds);
		const lines = this.lines.slice(this.index + 1, endIndex);
		this.index = endIndex + 1;

		return lines;
	}

	// Gives the content of the lines from the current line that match the pattern.
	private takeWhile(pattern: RegExp): string[] {
		const contents: string[] = [];
		for (; this.index < this.lines.length; this.index += 1) {
			const match = pattern.exec(this.lines[this.index].trim());
			if (!match) {
				break;
			}
			contents.push(match[1]);
		}

		return contents;
	}

	private takeTable(): string {
		const headerRows: string[] = [];
		const rows: string[] = [];
		for (; this.index < this.lines.length; this.index += 1) {
			const line = this.lines[this.index].trim();
			const headerRow = HEADER_ROW.exec(line);
			const row = ROW.exec(line);
			if (headerRow) {
				headerRows.push(toRow(headerRow[1], 'th'));
			} else if (row) {
				rows.push(toRow(row[1], 'td'));
			} else {
				break;
			}
		}
		const head = headerRows.length > 0 ? `<thead>${headerRows.join('')}</thead>` : '';
		const body = rows.length > 0 ? `<tbody>${rows.join('')}</tbody>` : '';
		const table = `<table>${head}${body}</table>`;

		return table;
	}

	private takeSpoiler(): string {
		const firstLine = SPOILER.exec(this.lines[this.index].trim())?.[1] ?? '';
		const lines = [firstLine];
		for (this.index += 1; this.index < this.lines.length && this.lines[this.index].trim() !== ''; this.index += 1) {
			if (!isEdumapsEditorNote(this.lines[this.index])) {
				lines.push(this.lines[this.index]);
			}
		}
		const spoiler = toParagraph(lines);

		return spoiler;
	}
}

// Converts lines in the text markup of Edumaps to HTML. Gives an empty text when the lines have no content.
// The HTML keeps each format of the source, also formats that a board does not have. Markup that is not known stays
// as text. The function does not throw.
export function convertEdumapsMarkup(lines: string[]): string {
	const html = convertEdumapsMarkupToBlocks(lines)
		.map((block) => block.html)
		.join('');

	return html;
}

// Gives the HTML of each block of the lines, in the order of the lines. The function does not throw.
export function convertEdumapsMarkupToBlocks(lines: string[]): EdumapsBlock[] {
	const blocks = new BlockMarkup(lines).convert();

	return blocks;
}
