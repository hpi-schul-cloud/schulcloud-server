import { type CheerioAPI, load } from 'cheerio';
import {
	type ColorPaletteEntry,
	createColorPaletteEntry,
	findPaletteValueWithNearestHue,
	getChroma,
	getHue,
	type LabColor,
	parseCssColor,
	toLabColor,
} from './board-import-color';
import {
	EDITOR_BACKGROUND_COLORS,
	EDITOR_FIRST_HEADING,
	EDITOR_NEXT_HEADING,
	EDITOR_TEXT_COLORS,
} from './board-import-editor-formats';
import { toSafeLinkUrl } from './board-import-link-url';

export interface ConvertedText {
	// Empty when the source has no text.
	html: string;
	hasLostFormatting: boolean;
}

type SourceNode = ReturnType<ReturnType<CheerioAPI['root']>['contents']>[number];
type SourceElement = Extract<SourceNode, { attribs: unknown }>;

interface Marks {
	isBold: boolean;
	isItalic: boolean;
	isUnderlined: boolean;
	isStruckThrough: boolean;
	isSubscript: boolean;
	isSuperscript: boolean;
	color?: string;
	backgroundColor?: string;
	href?: string;
}

// A part of a line with one set of marks. A run without marks is a line break.
interface Run {
	text: string;
	marks?: Marks;
}

interface Scope {
	marks: Marks;
	isPreformatted: boolean;
}

// Collects the output of one container. Without a wrapper the container holds only inline content, as a list item
// does, and a block of the source ends with a line break.
interface Target {
	parts: string[];
	runs: Run[];
	wrapper?: string;
}

interface ColorRule {
	palette: ColorPaletteEntry<string>[];
	// Below this chroma the colour is a grey, which the editor does not offer.
	minChroma: number;
	// A grey that is the colour of text without formatting, so that nothing is lost.
	isDefault: (color: LabColor) => boolean;
}

const toPalette = (colors: string[]): ColorPaletteEntry<string>[] =>
	colors.map((color) => createColorPaletteEntry(color, color));

const TEXT_COLOR_RULE: ColorRule = {
	palette: toPalette(EDITOR_TEXT_COLORS),
	minChroma: 15,
	isDefault: (color) => color.lightness < 40,
};
const BACKGROUND_COLOR_RULE: ColorRule = {
	palette: toPalette(EDITOR_BACKGROUND_COLORS),
	minChroma: 8,
	isDefault: (color) => color.lightness > 90,
};
const PARAGRAPH = 'p';
const MARK_COLOR = '#ffff00';

const HEADINGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const LISTS = new Set(['ul', 'ol']);
const IGNORED_ELEMENTS = new Set(['script', 'style', 'textarea', 'option', 'template', 'noscript', 'head', 'title']);
const BLOCK_ELEMENTS = new Set([
	...HEADINGS,
	'address',
	'article',
	'aside',
	'blockquote',
	'caption',
	'center',
	'dd',
	'details',
	'div',
	'dl',
	'dt',
	'fieldset',
	'figcaption',
	'figure',
	'footer',
	'form',
	'header',
	'hr',
	'li',
	'main',
	'nav',
	'p',
	'section',
	'summary',
	'table',
	'tbody',
	'td',
	'tfoot',
	'th',
	'thead',
	'tr',
]);
const FIXED_WIDTH_ELEMENTS = new Set(['code', 'kbd', 'samp', 'tt']);
const FONT_SIZE_ELEMENTS = new Set(['big', 'small']);
const LOST_ALIGNMENTS = new Set(['center', 'end', 'justify', 'right']);
const LOST_STYLES = ['font-family', 'font-size'];
const BOLD_FONT_WEIGHT = 600;

const TAG_MARKS = new Map<string, 'isBold' | 'isItalic' | 'isUnderlined' | 'isStruckThrough'>([
	['b', 'isBold'],
	['strong', 'isBold'],
	['i', 'isItalic'],
	['em', 'isItalic'],
	['u', 'isUnderlined'],
	['ins', 'isUnderlined'],
	['s', 'isStruckThrough'],
	['strike', 'isStruckThrough'],
	['del', 'isStruckThrough'],
]);

const NO_MARKS: Marks = {
	isBold: false,
	isItalic: false,
	isUnderlined: false,
	isStruckThrough: false,
	isSubscript: false,
	isSuperscript: false,
};

const COLLAPSIBLE_SPACE = /[ \t\n\r\f]+/g;
const INDENTATION = /(^ +)|( {2,})/g;
const FLOW_ELEMENTS = new Set([...HEADINGS, 'blockquote', 'hr', 'table']);

const isElement = (node: SourceNode): node is SourceElement => 'attribs' in node;

const isLineBreak = (run: Run | undefined): boolean => run !== undefined && run.marks === undefined;

const MARK_KEYS: (keyof Marks)[] = [
	'isBold',
	'isItalic',
	'isUnderlined',
	'isStruckThrough',
	'isSubscript',
	'isSuperscript',
	'color',
	'backgroundColor',
	'href',
];

const hasSameMarks = (first: Marks, second: Marks): boolean => MARK_KEYS.every((key) => first[key] === second[key]);

const escapeHtml = (text: string): string => {
	const escaped = text
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;')
		.replaceAll(' ', '&nbsp;');

	return escaped;
};

const parseStyle = (style: string | undefined): Map<string, string> => {
	const declarations = new Map<string, string>();
	for (const declaration of (style ?? '').split(';')) {
		const separator = declaration.indexOf(':');
		if (separator > 0) {
			const name = declaration.slice(0, separator).trim().toLowerCase();
			const value = declaration
				.slice(separator + 1)
				.trim()
				.toLowerCase();
			declarations.set(name, value);
		}
	}

	return declarations;
};

const serializeRun = (run: Run): string => {
	const { marks } = run;
	if (marks === undefined) {
		return '<br>';
	}

	const wrap = (isSet: boolean, tag: string, html: string): string => (isSet ? `<${tag}>${html}</${tag}>` : html);
	let html = escapeHtml(run.text);
	html = wrap(marks.isSuperscript, 'sup', html);
	html = wrap(marks.isSubscript, 'sub', html);
	html = wrap(marks.isStruckThrough, 's', html);
	html = wrap(marks.isUnderlined, 'u', html);
	html = wrap(marks.isItalic, 'i', html);
	html = wrap(marks.isBold, 'strong', html);
	if (marks.backgroundColor !== undefined) {
		html = `<span style="background-color:${marks.backgroundColor}">${html}</span>`;
	}
	if (marks.color !== undefined) {
		html = `<span style="color:${marks.color}">${html}</span>`;
	}
	if (marks.href !== undefined) {
		html = `<a href="${escapeHtml(marks.href)}" target="_blank" rel="noopener noreferrer">${html}</a>`;
	}

	return html;
};

// A space that does not break stays.
const trimEndSpaces = (text: string): string => {
	let end = text.length;
	while (end > 0 && text[end - 1] === ' ') {
		end -= 1;
	}
	const trimmed = text.slice(0, end);

	return trimmed;
};

// Removes the line breaks and the spaces at the end of a line. A browser does not show them.
const trimRuns = (runs: Run[]): Run[] => {
	const trimmedRuns = [...runs];
	let last = trimmedRuns.pop();
	while (last !== undefined) {
		const text = trimEndSpaces(last.text);
		if (last.marks !== undefined && text !== '') {
			trimmedRuns.push({ ...last, text });
			break;
		}
		last = trimmedRuns.pop();
	}

	return trimmedRuns;
};

class TextConversion {
	public hasLostFormatting = false;

	public hasText = false;

	private readonly headings = new Map<string, string>();

	constructor(private readonly $: CheerioAPI) {
		const levels = $([...HEADINGS].join(','))
			.toArray()
			.filter((node) => isElement(node))
			.map((heading) => heading.name);
		const sortedLevels = [...new Set(levels)].sort((first, second) => first.localeCompare(second));
		for (const [index, level] of sortedLevels.entries()) {
			this.headings.set(level, index === 0 ? EDITOR_FIRST_HEADING : EDITOR_NEXT_HEADING);
		}
		if (sortedLevels.length > 2) {
			this.hasLostFormatting = true;
		}
	}

	public convert(): string {
		const nodes = this.$.root().contents().toArray();
		const html = this.convertNodes(nodes, { marks: NO_MARKS, isPreformatted: false }, PARAGRAPH);

		return html;
	}

	// Without a wrapper the result has only inline content and lists.
	private convertNodes(nodes: SourceNode[], scope: Scope, wrapper?: string): string {
		const target: Target = { parts: [], runs: [], wrapper };
		this.walk(nodes, scope, target);
		this.flush(target);
		const html = target.parts.join('');

		return html;
	}

	private walk(nodes: SourceNode[], scope: Scope, target: Target): void {
		for (const node of nodes) {
			if (isElement(node)) {
				this.walkElement(node, scope, target);
			} else if (node.nodeType === 3) {
				this.addText(node.data, scope, target);
			}
		}
	}

	private walkElement(element: SourceElement, parentScope: Scope, target: Target): void {
		const { name } = element;
		if (IGNORED_ELEMENTS.has(name)) {
			return;
		}

		const scope: Scope = { ...parentScope, marks: this.readMarks(element, parentScope.marks) };
		const isFlow = target.wrapper !== undefined;
		if (name === 'br') {
			target.runs.push({ text: '' });
		} else if (LISTS.has(name)) {
			this.addPart(this.convertList(element, scope), target);
		} else if (name === 'pre') {
			this.hasLostFormatting = true;
			this.walkBlock(element, { ...scope, isPreformatted: true }, target, isFlow ? PARAGRAPH : undefined);
		} else if (isFlow && FLOW_ELEMENTS.has(name)) {
			this.walkFlowElement(element, scope, target);
		} else if (BLOCK_ELEMENTS.has(name)) {
			// A container for inline content cannot hold a heading or a quote. Their text stays as a line.
			this.hasLostFormatting ||= name === 'blockquote' || HEADINGS.has(name);
			this.walkBlock(element, scope, target, target.wrapper);
		} else {
			this.walk(element.children, scope, target);
		}
	}

	private walkFlowElement(element: SourceElement, scope: Scope, target: Target): void {
		const { name } = element;
		if (name === 'hr') {
			this.addPart('<hr>', target);
		} else if (name === 'table') {
			this.addPart(this.convertTable(element, scope), target);
		} else if (name === 'blockquote') {
			const content = this.convertNodes(element.children, scope, PARAGRAPH);
			this.addPart(content === '' ? '' : `<blockquote>${content}</blockquote>`, target);
		} else {
			this.walkBlock(element, scope, target, this.headings.get(name));
		}
	}

	private addPart(html: string, target: Target): void {
		this.flush(target);
		target.parts.push(html);
	}

	private walkBlock(element: SourceElement, scope: Scope, target: Target, wrapper: string | undefined): void {
		const outerWrapper = target.wrapper;
		this.endBlock(target);
		target.wrapper = wrapper;
		this.walk(element.children, scope, target);
		this.endBlock(target);
		target.wrapper = outerWrapper;
	}

	private endBlock(target: Target): void {
		if (target.wrapper !== undefined) {
			this.flush(target);
		} else if (target.runs.length > 0 && !isLineBreak(target.runs.at(-1))) {
			target.runs.push({ text: '' });
		}
	}

	private flush(target: Target): void {
		const runs = trimRuns(target.runs);
		const hasOnlyLineBreaks = runs.length === 0 && target.runs.some((run) => isLineBreak(run));
		target.runs = [];

		const html = runs.map((run) => serializeRun(run)).join('');
		if (target.wrapper === undefined) {
			target.parts.push(html);
		} else if (html !== '') {
			target.parts.push(`<${target.wrapper}>${html}</${target.wrapper}>`);
		} else if (hasOnlyLineBreaks && target.wrapper === PARAGRAPH) {
			// The source has an empty line here. The editor writes an empty paragraph in this way.
			target.parts.push('<p>&nbsp;</p>');
		}
	}

	private addText(sourceText: string, scope: Scope, target: Target): void {
		if (scope.isPreformatted) {
			for (const [index, line] of sourceText.split(/\r?\n/).entries()) {
				if (index > 0) {
					target.runs.push({ text: '' });
				}
				// HTML outside of pre collapses spaces, so the indentation is kept with spaces that do not break.
				const text = line.replaceAll('\t', '    ').replace(INDENTATION, (spaces) => ' '.repeat(spaces.length));
				this.addRun(text, scope.marks, target);
			}

			return;
		}

		const last = target.runs.at(-1);
		const isAfterSpace = last?.marks === undefined || last.text.endsWith(' ');
		const collapsedText = sourceText.replace(COLLAPSIBLE_SPACE, ' ');
		const text = isAfterSpace && collapsedText.startsWith(' ') ? collapsedText.slice(1) : collapsedText;
		this.addRun(text, scope.marks, target);
	}

	private addRun(text: string, marks: Marks, target: Target): void {
		if (text === '') {
			return;
		}
		if (text.trim() !== '') {
			this.hasText = true;
		}

		const last = target.runs.at(-1);
		if (last?.marks !== undefined && hasSameMarks(last.marks, marks)) {
			last.text += text;
		} else {
			target.runs.push({ text, marks });
		}
	}

	private convertList(list: SourceElement, scope: Scope): string {
		const items: string[] = [];
		for (const child of list.children) {
			const isNestedList = isElement(child) && LISTS.has(child.name);
			if (isNestedList && items.length > 0) {
				// An editor of a source can put a nested list next to the item that it is part of.
				items[items.length - 1] += this.convertList(child, scope);
			} else {
				const item = this.convertListItem(child, scope);
				if (item !== '') {
					items.push(item);
				}
			}
		}

		const itemsHtml = items.map((item) => `<li>${item}</li>`).join('');
		const html = itemsHtml === '' ? '' : `<${list.name}>${itemsHtml}</${list.name}>`;

		return html;
	}

	// Content that is not in an item becomes an item.
	private convertListItem(node: SourceNode, scope: Scope): string {
		if (!isElement(node) || node.name !== 'li') {
			return this.convertNodes([node], scope);
		}

		const itemScope: Scope = { ...scope, marks: this.readMarks(node, scope.marks) };
		const item = this.convertNodes(node.children, itemScope);

		return item;
	}

	private convertTable(table: SourceElement, scope: Scope): string {
		const isNamed = (node: SourceNode, names: string[]): node is SourceElement =>
			isElement(node) && names.includes(node.name);
		const sections = table.children.filter((child) => isNamed(child, ['thead', 'tbody', 'tfoot']));
		const rows = [table, ...sections].flatMap((parent) => parent.children.filter((child) => isNamed(child, ['tr'])));
		const rowsHtml = rows
			.map((row) => {
				const cells = row.children
					.filter((child) => isNamed(child, ['td', 'th']))
					.map((cell) => {
						const cellScope = { ...scope, marks: this.readMarks(cell, scope.marks) };
						const content = this.convertNodes(cell.children, cellScope);

						return `<${cell.name}>${content}</${cell.name}>`;
					});

				return cells.length === 0 ? '' : `<tr>${cells.join('')}</tr>`;
			})
			.join('');
		const html = rowsHtml === '' ? '' : `<figure class="table"><table><tbody>${rowsHtml}</tbody></table></figure>`;

		return html;
	}

	private readMarks(element: SourceElement, parentMarks: Marks): Marks {
		const { name, attribs } = element;
		const marks: Marks = { ...parentMarks };
		const tagMark = TAG_MARKS.get(name);
		if (tagMark !== undefined) {
			marks[tagMark] = true;
		} else if (name === 'sub' || name === 'sup') {
			marks.isSubscript = name === 'sub';
			marks.isSuperscript = name === 'sup';
		} else if (name === 'a') {
			marks.href = toSafeLinkUrl(attribs.href ?? '');
		} else if (name === 'mark') {
			marks.backgroundColor = this.toEditorColor(MARK_COLOR, BACKGROUND_COLOR_RULE);
		} else if (name === 'font') {
			if (attribs.color !== undefined) {
				marks.color = this.toEditorColor(attribs.color, TEXT_COLOR_RULE);
			}
			if (attribs.face !== undefined || attribs.size !== undefined) {
				this.hasLostFormatting = true;
			}
		} else if (FIXED_WIDTH_ELEMENTS.has(name) || FONT_SIZE_ELEMENTS.has(name) || name === 'center') {
			this.hasLostFormatting = true;
		}

		if (LOST_ALIGNMENTS.has((attribs.align ?? '').toLowerCase())) {
			this.hasLostFormatting = true;
		}
		this.readStyle(parseStyle(attribs.style), marks);

		return marks;
	}

	private readStyle(style: Map<string, string>, marks: Marks): void {
		const fontWeight = style.get('font-weight');
		if (fontWeight !== undefined) {
			const weight = Number.parseInt(fontWeight, 10);
			marks.isBold = Number.isNaN(weight) ? fontWeight.startsWith('bold') : weight >= BOLD_FONT_WEIGHT;
		}

		const fontStyle = style.get('font-style');
		if (fontStyle !== undefined) {
			marks.isItalic = fontStyle.startsWith('italic') || fontStyle.startsWith('oblique');
		}

		const decoration = `${style.get('text-decoration') ?? ''} ${style.get('text-decoration-line') ?? ''}`;
		marks.isUnderlined ||= decoration.includes('underline');
		marks.isStruckThrough ||= decoration.includes('line-through');

		const verticalAlign = style.get('vertical-align');
		if (verticalAlign === 'sub' || verticalAlign === 'super') {
			marks.isSubscript = verticalAlign === 'sub';
			marks.isSuperscript = verticalAlign === 'super';
		}

		const color = style.get('color');
		if (color !== undefined) {
			marks.color = this.toEditorColor(color, TEXT_COLOR_RULE);
		}

		const backgroundColor = style.get('background-color') ?? style.get('background');
		if (backgroundColor !== undefined) {
			marks.backgroundColor = this.toEditorColor(backgroundColor, BACKGROUND_COLOR_RULE);
		}

		const hasLostStyle =
			LOST_ALIGNMENTS.has(style.get('text-align') ?? '') || LOST_STYLES.some((lostStyle) => style.has(lostStyle));
		if (hasLostStyle) {
			this.hasLostFormatting = true;
		}
	}

	// Gives the nearest colour of the editor, or undefined for text without a colour.
	private toEditorColor(sourceColor: string, rule: ColorRule): string | undefined {
		const rgbColor = parseCssColor(sourceColor);
		if (rgbColor === undefined) {
			this.hasLostFormatting = true;

			return undefined;
		}
		if (rgbColor.alpha === 0) {
			return undefined;
		}

		const labColor = toLabColor(rgbColor);
		if (getChroma(labColor) < rule.minChroma) {
			if (!rule.isDefault(labColor)) {
				this.hasLostFormatting = true;
			}

			return undefined;
		}

		// The colours of the editor are all dark for text and all light for the background. A source colour of
		// another lightness is nearer to a wrong colour in the full distance, so only the hue is compared.
		const editorColor = findPaletteValueWithNearestHue(getHue(rgbColor), rule.palette);

		return editorColor;
	}
}

// Converts the HTML of a source to the HTML that the text element of a board keeps. The result contains only the
// tags and attributes that the editor of the client writes. The text itself stays complete.
export const convertBoardImportText = (sourceHtml: string): ConvertedText => {
	const conversion = new TextConversion(load(sourceHtml, null, false));
	const html = conversion.convert();
	const convertedText: ConvertedText = {
		html: conversion.hasText ? html : '',
		hasLostFormatting: conversion.hasLostFormatting,
	};

	return convertedText;
};
