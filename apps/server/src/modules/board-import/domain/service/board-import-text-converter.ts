import { type CheerioAPI, load } from 'cheerio';
import { encode } from 'html-entities';
import sanitizeHtml from 'sanitize-html';
import { EDITOR_FIRST_HEADING, EDITOR_NEXT_HEADING } from './board-import-editor-formats';
import { toSafeLinkUrl } from './board-import-link-url';
import { type EditorColor, toEditorBackgroundColor, toEditorTextColor } from './board-import-text-color';

export interface ConvertedText {
	// Empty when the source has no text.
	html: string;
	hasLostFormatting: boolean;
}

type SourceParent = ReturnType<CheerioAPI['root']>[number];
type SourceNode = SourceParent['children'][number];
type SourceElement = Extract<SourceNode, { attribs: unknown }>;

const PARAGRAPH = 'p';
const HEADINGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'];
const IGNORED_ELEMENTS = ['script', 'style', 'textarea', 'option', 'template', 'noscript', 'head', 'title'];
// Blocks without a format of their own. Each one becomes a paragraph.
const PLAIN_BLOCKS = [
	'address',
	'article',
	'aside',
	'center',
	'details',
	'div',
	'figcaption',
	'footer',
	'form',
	'header',
	'main',
	'nav',
	'pre',
	'section',
	'summary',
];
const BLOCKS = new Set([...HEADINGS, ...PLAIN_BLOCKS, 'blockquote', 'figure', 'hr', 'ol', 'p', 'table', 'ul']);
// The editor gives these blocks only inline content. A block in them moves one level up.
const INLINE_CONTAINERS = [...HEADINGS, ...PLAIN_BLOCKS, 'p'];
const LOST_ELEMENTS = new Set(['big', 'center', 'code', 'kbd', 'pre', 'samp', 'small', 'tt']);
const LOST_ALIGNMENTS = new Set(['center', 'end', 'justify', 'right']);
const LOST_STYLES = ['font-family', 'font-size'];
const BOLD_FONT_WEIGHT = 600;
const MARK_COLOR = '#ffff00';
const INDENTATION = /(^ +)|( {2,})/g;
const NO_BREAK_SPACE = ' ';

const EDITOR_TAGS = [
	EDITOR_FIRST_HEADING,
	EDITOR_NEXT_HEADING,
	'a',
	'blockquote',
	'br',
	'figure',
	'hr',
	'i',
	'li',
	'ol',
	'p',
	's',
	'span',
	'strong',
	'sub',
	'sup',
	'table',
	'tbody',
	'td',
	'th',
	'thead',
	'tr',
	'u',
	'ul',
];
const EDITOR_TAG_OF_SOURCE_TAG: Record<string, string> = {
	...Object.fromEntries(PLAIN_BLOCKS.map((block) => [block, PARAGRAPH])),
	b: 'strong',
	del: 's',
	em: 'i',
	ins: 'u',
	strike: 's',
};

const isElement = (node: SourceNode | SourceParent): node is SourceElement => 'attribs' in node;

const isBlock = (node: SourceNode): boolean => isElement(node) && BLOCKS.has(node.name);

const isLineBreak = (node: SourceNode | undefined): boolean =>
	node !== undefined && isElement(node) && node.name === 'br';

const hasContent = (node: SourceNode): boolean => isElement(node) || (node.nodeType === 3 && node.data.trim() !== '');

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

class TextPreparation {
	public hasLostFormatting = false;

	constructor(private readonly document: CheerioAPI) {}

	public prepare(): void {
		this.document(IGNORED_ELEMENTS.join(',')).remove();
		this.document('figure').contents().unwrap();
		for (const pre of this.findElements('pre')) {
			this.keepLinesOfCode(pre);
		}
		for (const element of this.findElements('*')) {
			this.convertFormats(element);
		}

		// From the inside to the outside, so that a block moves up through each container around it.
		for (const container of this.findElements(INLINE_CONTAINERS.join(',')).reverse()) {
			if (container.children.some((child) => isBlock(child))) {
				this.wrapInlineContent(container, HEADINGS.includes(container.name) ? container.name : PARAGRAPH);
				this.document(container).replaceWith(this.document(container).contents());
			}
		}
		for (const parent of [...this.findElements('blockquote'), ...this.document.root().toArray()]) {
			this.wrapInlineContent(parent, PARAGRAPH);
		}
		this.document('table').wrap('<figure class="table"></figure>');
	}

	private findElements(selector: string): SourceElement[] {
		const elements = this.document(selector)
			.toArray()
			.filter((node) => isElement(node));

		return elements;
	}

	// HTML outside of pre collapses spaces and line breaks, so they become tags and spaces that do not break.
	private keepLinesOfCode(pre: SourceElement): void {
		const textNodes = this.document(pre)
			.find('*')
			.addBack()
			.contents()
			.toArray()
			.filter((node) => node.nodeType === 3);
		for (const textNode of textNodes) {
			const lines = this.document(textNode)
				.text()
				.split(/\r?\n/)
				.map((line) =>
					line.replaceAll('\t', '    ').replace(INDENTATION, (spaces) => NO_BREAK_SPACE.repeat(spaces.length))
				);
			this.document(textNode).replaceWith(lines.map((line) => encode(line)).join('<br>'));
		}
	}

	// Puts the formats of the tag, the attributes and the inline style around the content, as tags of the editor.
	private convertFormats(element: SourceElement): void {
		const { name, attribs } = element;
		const selection = this.document(element);
		if (name === 'a') {
			this.convertLink(element);
		}

		const style = parseStyle(attribs.style);
		// From the outside to the inside.
		const wrappers: string[] = [];
		const color = style.get('color') ?? (name === 'font' ? attribs.color : undefined);
		if (color !== undefined) {
			this.addColor(wrappers, 'color', toEditorTextColor(color));
		}
		const backgroundColor =
			style.get('background-color') ?? style.get('background') ?? (name === 'mark' ? MARK_COLOR : undefined);
		if (backgroundColor !== undefined) {
			this.addColor(wrappers, 'background-color', toEditorBackgroundColor(backgroundColor));
		}
		const fontWeight = style.get('font-weight') ?? '';
		if (fontWeight.startsWith('bold') || Number.parseInt(fontWeight, 10) >= BOLD_FONT_WEIGHT) {
			wrappers.push('<strong>');
		}
		const fontStyle = style.get('font-style') ?? '';
		if (fontStyle.startsWith('italic') || fontStyle.startsWith('oblique')) {
			wrappers.push('<i>');
		}
		const decoration = `${style.get('text-decoration') ?? ''} ${style.get('text-decoration-line') ?? ''}`;
		if (decoration.includes('underline')) {
			wrappers.push('<u>');
		}
		if (decoration.includes('line-through')) {
			wrappers.push('<s>');
		}
		const verticalAlign = style.get('vertical-align');
		if (verticalAlign === 'sub' || verticalAlign === 'super') {
			wrappers.push(verticalAlign === 'sub' ? '<sub>' : '<sup>');
		}

		this.hasLostFormatting ||=
			LOST_ELEMENTS.has(name) ||
			(name === 'font' && (attribs.face !== undefined || attribs.size !== undefined)) ||
			LOST_ALIGNMENTS.has((attribs.align ?? '').toLowerCase()) ||
			LOST_ALIGNMENTS.has(style.get('text-align') ?? '') ||
			LOST_STYLES.some((lostStyle) => style.has(lostStyle));

		selection.removeAttr('style');
		if (element.children.length > 0) {
			for (const wrapper of wrappers.reverse()) {
				selection.wrapInner(wrapper);
			}
		}
		if (name === 'span') {
			selection.replaceWith(selection.contents());
		}
	}

	private convertLink(link: SourceElement): void {
		const selection = this.document(link);
		const href = toSafeLinkUrl(link.attribs.href ?? '');
		if (href === undefined) {
			selection.replaceWith(selection.contents());
		} else {
			selection.attr({ href, target: '_blank', rel: 'noopener noreferrer' });
		}
	}

	private addColor(wrappers: string[], property: string, color: EditorColor): void {
		if (color.value !== undefined) {
			wrappers.push(`<span style="${property}:${color.value}">`);
		}
		this.hasLostFormatting ||= color.isLost;
	}

	// Puts each sequence of inline content that is next to a block into a block of its own.
	private wrapInlineContent(parent: SourceParent | SourceElement, wrapper: string): void {
		let inlineNodes: SourceNode[] = [];
		const wrap = (): void => {
			// A browser does not show a line break at the end of a block.
			while (isLineBreak(inlineNodes.at(-1))) {
				this.document(inlineNodes.pop()).remove();
			}
			if (inlineNodes.some((node) => hasContent(node))) {
				this.document(inlineNodes).wrapAll(`<${wrapper}>`);
			} else {
				this.document(inlineNodes).remove();
			}
			inlineNodes = [];
		};

		for (const child of [...parent.children]) {
			if (isBlock(child)) {
				wrap();
			} else {
				inlineNodes.push(child);
			}
		}
		wrap();
	}
}

// The editor has two heading levels. The highest level of the source becomes the first one, each other level
// becomes the second one.
const mapHeadingTags = (document: CheerioAPI): Record<string, string> => {
	const sourceTags = HEADINGS.filter((heading) => document(heading).length > 0);
	const tags: Record<string, string> = {};
	for (const [index, tag] of sourceTags.entries()) {
		tags[tag] = index === 0 ? EDITOR_FIRST_HEADING : EDITOR_NEXT_HEADING;
	}

	return tags;
};

// Converts the HTML of a source to the HTML that the text element of a board keeps. The result contains only the
// tags and attributes that the editor of the client writes. The text itself stays complete.
export const convertBoardImportText = (sourceHtml: string): ConvertedText => {
	const document = load(sourceHtml, null, false);
	const preparation = new TextPreparation(document);
	preparation.prepare();
	const headingTags = mapHeadingTags(document);

	const html = sanitizeHtml(document.html(), {
		allowedTags: EDITOR_TAGS,
		allowedAttributes: { a: ['href', 'target', 'rel'], figure: ['class'], span: ['style'] },
		transformTags: { ...EDITOR_TAG_OF_SOURCE_TAG, ...headingTags },
	});
	const convertedText: ConvertedText = {
		html: document.root().text().trim() === '' ? '' : html,
		hasLostFormatting: preparation.hasLostFormatting || Object.keys(headingTags).length > 2,
	};

	return convertedText;
};
