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
const IGNORED_ELEMENTS = [
	'audio',
	'canvas',
	'embed',
	'head',
	'iframe',
	'img',
	'noscript',
	'object',
	'option',
	'picture',
	'script',
	'style',
	'template',
	'textarea',
	'title',
	'video',
];
// Blocks without a format of their own. Each one becomes a paragraph.
const PLAIN_BLOCKS = [
	'address',
	'article',
	'aside',
	'center',
	'dd',
	'details',
	'div',
	'dl',
	'dt',
	'fieldset',
	'figcaption',
	'footer',
	'form',
	'header',
	'hgroup',
	'legend',
	'main',
	'nav',
	'pre',
	'section',
	'summary',
];
const LISTS = new Set(['menu', 'ol', 'ul']);
const BLOCKS = new Set([...HEADINGS, ...PLAIN_BLOCKS, ...LISTS, 'blockquote', 'figure', 'hr', 'p', 'table']);
// Parts of a list or a table that can contain blocks.
const BLOCK_CELLS = new Set(['li', 'td', 'th']);
// The editor gives these blocks only inline content. A block in them moves one level up.
const INLINE_CONTAINERS = [...HEADINGS, ...PLAIN_BLOCKS, 'p'];
const LOST_ELEMENTS = new Set(['big', 'center', 'code', 'kbd', 'pre', 'samp', 'small', 'tt']);
const LOST_ALIGNMENTS = new Set(['center', 'end', 'justify', 'right']);
const LOST_STYLES = ['font-family', 'font-size'];
const BOLD_FONT_WEIGHT = 600;
const MARK_COLOR = '#ffff00';
const INDENTATION = / {2,}|^ /g;
const IMPORTANT = /\s*!\s*important$/;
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
	menu: 'ul',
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
			// The longhand gives the same lines as the shorthand.
			const name = declaration
				.slice(0, separator)
				.trim()
				.toLowerCase()
				.replace(/^text-decoration-line$/, 'text-decoration');
			const value = declaration
				.slice(separator + 1)
				.trim()
				.toLowerCase()
				.replace(IMPORTANT, '');
			declarations.set(name, value);
		}
	}

	return declarations;
};

type Style = Map<string, string>;

interface StyleFormat {
	tag: string;
	// Source tags that lose their format when the style sets the property to another value.
	sourceTags: string[];
	property: string;
	isOn: (value: string) => boolean;
}

const STYLE_FORMATS: StyleFormat[] = [
	{
		tag: 'strong',
		sourceTags: ['b', 'strong'],
		property: 'font-weight',
		isOn: (value) => value.startsWith('bold') || Number.parseInt(value, 10) >= BOLD_FONT_WEIGHT,
	},
	{
		tag: 'i',
		sourceTags: ['em', 'i'],
		property: 'font-style',
		isOn: (value) => value.startsWith('italic') || value.startsWith('oblique'),
	},
	{ tag: 'u', sourceTags: ['ins', 'u'], property: 'text-decoration', isOn: (value) => value.includes('underline') },
	{
		tag: 's',
		sourceTags: ['del', 's', 'strike'],
		property: 'text-decoration',
		isOn: (value) => value.includes('line-through'),
	},
	{ tag: 'sub', sourceTags: [], property: 'vertical-align', isOn: (value) => value === 'sub' },
	{ tag: 'sup', sourceTags: [], property: 'vertical-align', isOn: (value) => value === 'super' },
];

const isFormatLost = ({ name, attribs }: SourceElement, style: Style): boolean =>
	LOST_ELEMENTS.has(name) ||
	(name === 'font' && (attribs.face !== undefined || attribs.size !== undefined)) ||
	LOST_ALIGNMENTS.has((attribs.align ?? '').toLowerCase()) ||
	LOST_ALIGNMENTS.has(style.get('text-align') ?? '') ||
	LOST_STYLES.some((lostStyle) => style.has(lostStyle));

class TextPreparation {
	public hasLostFormatting = false;

	constructor(private readonly document: CheerioAPI) {}

	public prepare(): void {
		this.removeContentWithoutText();
		for (const pre of this.findElements('pre')) {
			this.keepLinesOfCode(pre);
		}
		for (const element of this.findElements('*')) {
			this.convertFormats(element);
		}
		this.moveBlocksOutOfInlineContent();
		for (const parent of [...this.findElements('blockquote'), ...this.document.root().toArray()]) {
			this.wrapInlineContent(parent, PARAGRAPH);
		}
		this.document('table').wrap('<figure class="table"></figure>');
	}

	private removeContentWithoutText(): void {
		this.document(IGNORED_ELEMENTS.join(',')).remove();
		for (const figure of this.findElements('figure')) {
			this.document(figure).replaceWith(this.document(figure).contents());
		}
		// An empty heading shows only an empty line, so it does not take a heading level.
		for (const heading of this.findElements(HEADINGS.join(','))) {
			if (this.document(heading).text().trim() === '') {
				heading.name = PARAGRAPH;
			}
		}
	}

	private moveBlocksOutOfInlineContent(): void {
		for (const element of this.findElements('*').reverse()) {
			if (!isBlock(element) && !BLOCK_CELLS.has(element.name) && element.children.some((child) => isBlock(child))) {
				this.moveIntoBlocks(element);
			}
		}
		// From the inside to the outside, so that a block moves up through each container around it.
		for (const container of this.findElements(INLINE_CONTAINERS.join(',')).reverse()) {
			if (container.children.some((child) => isBlock(child))) {
				this.wrapInlineContent(container, HEADINGS.includes(container.name) ? container.name : PARAGRAPH);
				this.document(container).replaceWith(this.document(container).contents());
			}
		}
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
		const linkUrl = name === 'a' ? toSafeLinkUrl(attribs.href ?? '') : undefined;
		if (linkUrl !== undefined) {
			selection.attr({ href: linkUrl, target: '_blank', rel: 'noopener noreferrer' });
		}

		const style = parseStyle(attribs.style);
		const formats = STYLE_FORMATS.map((format) => {
			const value = style.get(format.property);

			return { format, isOn: value ? format.isOn(value) : undefined };
		});
		// From the outside to the inside.
		const wrappers = [
			...this.getColorWrappers(element, style),
			...formats.filter(({ isOn }) => isOn === true).map(({ format }) => `<${format.tag}>`),
		];
		// A style can switch off the format of its own tag, as in the HTML that Google Docs copies.
		const isTagFormatOff = formats.some(({ format, isOn }) => isOn === false && format.sourceTags.includes(name));
		this.hasLostFormatting ||= isFormatLost(element, style);

		selection.removeAttr('style');
		if (element.children.length > 0) {
			for (const wrapper of wrappers.reverse()) {
				selection.wrapInner(wrapper);
			}
		}
		if (name === 'span' || (name === 'a' && linkUrl === undefined) || isTagFormatOff) {
			selection.replaceWith(selection.contents());
		}
	}

	private getColorWrappers({ name, attribs }: SourceElement, style: Style): string[] {
		const color = style.get('color') ?? (name === 'font' ? attribs.color : undefined);
		const backgroundColor =
			style.get('background-color') ?? style.get('background') ?? (name === 'mark' ? MARK_COLOR : undefined);
		const wrappers = [
			this.toColorWrapper('color', color, toEditorTextColor),
			this.toColorWrapper('background-color', backgroundColor, toEditorBackgroundColor),
		].filter((wrapper) => wrapper !== undefined);

		return wrappers;
	}

	private toColorWrapper(
		property: string,
		sourceColor: string | undefined,
		toEditorColor: (sourceColor: string) => EditorColor
	): string | undefined {
		if (sourceColor === undefined) {
			return undefined;
		}
		const color = toEditorColor(sourceColor);
		this.hasLostFormatting ||= color.isLost;
		const wrapper = color.value === undefined ? undefined : `<span style="${property}:${color.value}">`;

		return wrapper;
	}

	// The editor has no block in inline content. Thus the inline element goes around each sequence of inline content
	// next to the blocks and into each block.
	private moveIntoBlocks(inline: SourceElement): void {
		const selection = this.document(inline);
		const wrapper = this.document.html(selection.clone().empty());
		let inlineNodes: SourceNode[] = [];
		const wrapInlineNodes = (): void => {
			if (inlineNodes.some((node) => hasContent(node))) {
				this.document(inlineNodes).wrapAll(wrapper);
			}
			inlineNodes = [];
		};

		const children = inline.children.slice();
		for (const child of children) {
			if (isElement(child) && isBlock(child)) {
				wrapInlineNodes();
				this.wrapBlockContent(child, wrapper);
			} else {
				inlineNodes.push(child);
			}
		}
		wrapInlineNodes();
		selection.replaceWith(selection.contents());
	}

	// A list or a table gives the format to the content of its items or cells.
	private wrapBlockContent(block: SourceElement, wrapper: string): void {
		if (LISTS.has(block.name) || block.name === 'table') {
			const selection = this.document(block);
			const cells = LISTS.has(block.name)
				? selection.children('li')
				: selection.children().children('tr').children('td, th');
			for (const cell of cells.toArray()) {
				this.wrapBlockContent(cell, wrapper);
			}
		} else if (block.name !== 'hr' && block.children.length > 0) {
			this.document(block).wrapInner(wrapper);
			const innerWrapper = block.children[0];
			if (isElement(innerWrapper) && innerWrapper.children.some((child) => isBlock(child))) {
				this.moveIntoBlocks(innerWrapper);
			}
		}
	}

	// Puts each sequence of inline content that is next to a block into a block of its own.
	private wrapInlineContent(parent: SourceParent | SourceElement, wrapper: string): void {
		let inlineNodes: SourceNode[] = [];
		const wrap = (): void => {
			// A browser does not show the last line break of a block, but the editor does. A line break that stays at
			// the end gets a space after it, as the editor writes an empty line.
			if (isLineBreak(inlineNodes.at(-1))) {
				this.document(inlineNodes.pop()).remove();
			}
			if (inlineNodes.some((node) => hasContent(node))) {
				this.document(inlineNodes).wrapAll(`<${wrapper}>`);
				if (isLineBreak(inlineNodes.at(-1))) {
					this.document(inlineNodes.at(-1)).after(NO_BREAK_SPACE);
				}
			} else {
				this.document(inlineNodes).remove();
			}
			inlineNodes = [];
		};

		const children = parent.children.slice();
		for (const child of children) {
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
