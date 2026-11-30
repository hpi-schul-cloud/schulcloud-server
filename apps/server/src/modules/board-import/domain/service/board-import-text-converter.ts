import { type CheerioAPI, load } from 'cheerio';
import { mapHeadingTags, type Marks, NO_MARKS, readElementMarks } from './board-import-source-formats';
import {
	appendLineBreak,
	appendText,
	collapseSpaces,
	isLineBreak,
	type Run,
	serializeRuns,
	toPreformattedLines,
	trimRuns,
} from './board-import-text-runs';

export interface ConvertedText {
	// Empty when the source has no text.
	html: string;
	hasLostFormatting: boolean;
}

type SourceNode = ReturnType<ReturnType<CheerioAPI['root']>['contents']>[number];
type SourceElement = Extract<SourceNode, { attribs: unknown }>;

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

const PARAGRAPH = 'p';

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
const FLOW_ELEMENTS = new Set([...HEADINGS, 'blockquote', 'hr', 'table']);

const isElement = (node: SourceNode): node is SourceElement => 'attribs' in node;

class TextConversion {
	public hasLostFormatting = false;

	public hasText = false;

	private readonly headingTags: Map<string, string>;

	constructor(private readonly $: CheerioAPI) {
		const sourceTags = $([...HEADINGS].join(','))
			.toArray()
			.filter((node) => isElement(node))
			.map((heading) => heading.name);
		const headings = mapHeadingTags(sourceTags);
		this.headingTags = headings.tags;
		this.hasLostFormatting = headings.hasLostFormatting;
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
			appendLineBreak(target.runs);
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
			this.walkBlock(element, scope, target, this.headingTags.get(name));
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
			appendLineBreak(target.runs);
		}
	}

	private flush(target: Target): void {
		const runs = trimRuns(target.runs);
		const hasOnlyLineBreaks = runs.length === 0 && target.runs.some((run) => isLineBreak(run));
		target.runs = [];

		const html = serializeRuns(runs);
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
			for (const [index, line] of toPreformattedLines(sourceText).entries()) {
				if (index > 0) {
					appendLineBreak(target.runs);
				}
				this.addRun(line, scope.marks, target);
			}

			return;
		}

		this.addRun(collapseSpaces(sourceText, target.runs), scope.marks, target);
	}

	private addRun(text: string, marks: Marks, target: Target): void {
		if (text.trim() !== '') {
			this.hasText = true;
		}
		appendText(target.runs, text, marks);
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
		const { marks, hasLostFormatting } = readElementMarks(element, parentMarks);
		this.hasLostFormatting ||= hasLostFormatting;

		return marks;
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
