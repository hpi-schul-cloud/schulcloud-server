import { type IntermediateElement, IntermediateElementType } from '@modules/board-import';
import {
	convertEdumapsMarkup,
	convertEdumapsMarkupToBlocks,
	EDUMAPS_CODE_FENCE,
	findEdumapsLineAfter,
	hasEdumapsReadAloud,
	isEdumapsEditorNote,
} from './edumaps-markup';

export enum EdumapsNotSupportedKind {
	COUNTDOWN = 'countdown',
	POLL = 'poll',
	CHECKLIST = 'checklist',
	QUIZ = 'quiz',
	LANGUAGE_EXERCISE = 'language-exercise',
}

const LINE_BREAK = /\r\n|\r|\n/;
const ADDRESS = /^https?:\/\/\S+$/i;
const SPACES = /\s+/;
const SPACES_IN_TEXT = /\s+/g;

// A file that a user uploaded: https://www.edumaps.de/file/<name>/<key>
const UPLOAD_HOST = 'www.edumaps.de';
const UPLOAD_PATH = /^\/file\/([^/]+)/;
// A file of the media library: https://playout.edumaps.de/<type>/<name>
const MEDIA_LIBRARY_HOST = 'playout.edumaps.de';
// The mapper makes file elements only for these hosts. The worker loads files only from them and from the host of
// the team texts.
export const EDUMAPS_FILE_HOSTS: readonly string[] = [UPLOAD_HOST, MEDIA_LIBRARY_HOST];
// A team text is a pad of an Etherpad: https://team.edumaps.de/p/<pad>
export const EDUMAPS_TEAM_TEXT_HOST = 'team.edumaps.de';
const TEAM_TEXT_PATH = /^\/p\/[^/]+$/;
// The export of an Etherpad gives the text of a pad as HTML, with its formats and without its authors.
const TEAM_TEXT_EXPORT_PATH = '/export/html';
const EXTENSION = /\.[a-z\d]+$/i;
// A caption can be a long text. The name of the file keeps only its start.
const FILE_NAME_MAX_LENGTH = 100;
const PATH_SEPARATORS = / ?[/\\] ?/g;

const QR_CODE = String.raw`\{qrcode:([^{}]*)\}`;
const QR_CODE_IN_LINE = new RegExp(QR_CODE, 'g');
const QR_CODE_WIDGET = new RegExp(`^${QR_CODE}$`);
const COUNTDOWN = '&&count:[^&]*&&';
const COUNTDOWN_IN_LINE = new RegExp(COUNTDOWN, 'g');
const WIDGET = String.raw`\{qrcode:[^{}]*\}|${COUNTDOWN}`;
const WIDGET_IN_LINE = new RegExp(WIDGET, 'g');
// One match is a row of widgets with the spaces around them. A match starts only at the start of a run of spaces, so
// a long run of spaces is not scanned again from each of its positions.
const WIDGETS_IN_LINE = new RegExp(String.raw`(?<![ \t])[ \t]*(?:${WIDGET})(?:[ \t]*(?:${WIDGET}))*[ \t]*`, 'g');
const SPACE_AT_START = /^[ \t]/;
const SPACE_AT_END = /[ \t]$/;
const SPACE = /[ \t]/;
const WORD_CHARACTER = /^[\p{L}\p{N}]$/u;
const WIDGET_START = /^<(poll|check|quiz|test)[\w-]*>$/;
const BULLET = '- ';
const CORRECT_ANSWER = /^#\s*/;

// An entry of a widget cannot contain another widget. A QR code keeps its content as text.
const toEntryText = (entry: string): string => {
	const text = entry
		.replace(QR_CODE_IN_LINE, (_qrCode: string, content: string) => content.trim())
		.replace(COUNTDOWN_IN_LINE, '')
		.trim();

	return text;
};

const toBullets = (entries: string[]): string[] => entries.map((entry) => `${BULLET}${entry}`);

const toEntryList = (entries: string[]): string => {
	const html = convertEdumapsMarkup(toBullets(entries));

	return html;
};

// The first line of a quiz is the question. The answers become a list, without the mark of the correct answer.
const toQuestionWithAnswers = ([question, ...answers]: string[]): string => {
	const answerLines = toBullets(answers.map((answer) => answer.replace(CORRECT_ANSWER, '')));
	const html = convertEdumapsMarkup([question, '', ...answerLines]);

	return html;
};

interface Widget {
	kind: EdumapsNotSupportedKind;
	end: RegExp;
	isStartTagAlsoEnd?: boolean;
	// Gives the entries of the widget as HTML. A widget without it has no text that a reader of the board may see.
	toHtml?: (entries: string[]) => string;
}

// The end of a widget can have another suffix than its start, for example <test1-en> and </test1>. The end of a
// checklist can also repeat its start tag, for example <check-yesno> and <check-yesno>.
const WIDGETS = new Map<string, Widget>([
	['poll', { kind: EdumapsNotSupportedKind.POLL, end: /^<\/poll[\w-]*>$/, toHtml: toEntryList }],
	[
		'check',
		{ kind: EdumapsNotSupportedKind.CHECKLIST, end: /^<\/check[\w-]*>$/, isStartTagAlsoEnd: true, toHtml: toEntryList },
	],
	['quiz', { kind: EdumapsNotSupportedKind.QUIZ, end: /^<\/quiz[\w-]*>$/, toHtml: toQuestionWithAnswers }],
	// The marks of the solutions of a language exercise are not documented, so its lines do not become text.
	['test', { kind: EdumapsNotSupportedKind.LANGUAGE_EXERCISE, end: /^<\/test[\w-]*>$/ }],
]);

const toNotSupported = (kind: EdumapsNotSupportedKind, html?: string): IntermediateElement => {
	const element: IntermediateElement = {
		type: IntermediateElementType.NOT_SUPPORTED,
		kind,
		...(html !== undefined && { html }),
	};

	return element;
};

// Gives the name of the file in the link of an uploaded file, as the link has it.
const toUploadName = (url: URL): string | undefined => {
	const name = url.hostname === UPLOAD_HOST ? UPLOAD_PATH.exec(url.pathname)?.[1] : undefined;

	return name;
};

// True when the address is the link of an uploaded file. Such a link gives the file, or a page with a player that has
// the address of the file.
export const isEdumapsUploadLink = (address: string): boolean => {
	const isUploadLink = URL.canParse(address) && toUploadName(new URL(address)) !== undefined;

	return isUploadLink;
};

// Edumaps gives a player page only for a video or audio file. The link of an image, a PDF or an H5P file gives the file.
const EXTENSION_WITHOUT_PLAYER = /\.(png|jpe?g|gif|webp|svg|bmp|pdf|h5p)$/i;

// True when the address is the link of an uploaded file that can give a player page in place of the file.
export const isEdumapsPlayerLink = (address: string): boolean => {
	const name = URL.canParse(address) ? toUploadName(new URL(address)) : undefined;
	const isPlayerLink = name !== undefined && !EXTENSION_WITHOUT_PLAYER.test(name);

	return isPlayerLink;
};

const toUrl = (address: string): URL | undefined => {
	const url = ADDRESS.test(address) && URL.canParse(address) ? new URL(address) : undefined;

	return url;
};

// Gives the address of the text of a team text, or undefined when the address is not a pad.
// The worker loads only with HTTPS.
const toTeamTextExportUrl = (url: URL): string | undefined => {
	const path = url.pathname.replace(/\/$/, '');
	if (url.protocol !== 'https:' || !TEAM_TEXT_PATH.test(path)) {
		return undefined;
	}
	const exportUrl = `${url.origin}${path}${TEAM_TEXT_EXPORT_PATH}`;

	return exportUrl;
};

// Gives the name of the file in the address, or undefined when the address is not a file of Edumaps.
// The worker loads files only with HTTPS, so an HTTP address stays a link.
const toFileNameOfAddress = (url: URL): string | undefined => {
	if (url.protocol !== 'https:') {
		return undefined;
	}

	const encodedName = url.hostname === MEDIA_LIBRARY_HOST ? url.pathname.split('/').at(-1) : toUploadName(url);
	if (encodedName === undefined || !EXTENSION.test(encodedName)) {
		return undefined;
	}

	let name: string;
	try {
		name = decodeURIComponent(encodedName);
	} catch {
		name = encodedName;
	}

	return name;
};

// The caption is the text that Edumaps shows for the file. The media library adds the type of the file in brackets.
const toCaptionWithoutType = (caption: string, extension: string): string => {
	const typeInBrackets = `(${extension.slice(1)})`;
	const text = caption.replace(SPACES_IN_TEXT, ' ').trim();
	const captionWithoutType = text.toLowerCase().endsWith(typeInBrackets)
		? text.slice(0, -typeInBrackets.length).trimEnd()
		: text;

	return captionWithoutType;
};

// The name gets the extension of the file, and it has no separator of a path.
const toFileName = (caption: string, nameOfAddress: string, extension: string): string => {
	let name = toCaptionWithoutType(caption, extension).replace(PATH_SEPARATORS, '-');
	if (name.toLowerCase().endsWith(extension)) {
		name = name.slice(0, -extension.length).trimEnd();
	}
	// The cut counts code points, so it does not split an emoji.
	const shortName = Array.from(name).slice(0, FILE_NAME_MAX_LENGTH).join('').trimEnd();
	const fileName = name === '' ? nameOfAddress.replace(PATH_SEPARATORS, '-') : `${shortName}${extension}`;

	return fileName;
};

class BoxContent {
	private readonly elements: IntermediateElement[] = [];

	private textLines: string[] = [];

	// The widgets in the text lines, with the index of the text line that they belong to.
	private widgetsOfText: { textLine: number; element: IntermediateElement }[] = [];

	private index = 0;

	private readonly missingEnds = new Set<string | RegExp>();

	constructor(private readonly lines: string[]) {}

	public map(): IntermediateElement[] {
		while (this.index < this.lines.length) {
			this.mapNextLines();
		}
		this.endText();

		return this.elements;
	}

	private mapNextLines(): void {
		const line = this.lines[this.index].trim();
		const widget = WIDGETS.get(WIDGET_START.exec(line)?.[1] ?? '');
		const widgetEnd = widget === undefined ? -1 : this.findWidgetEnd(widget, line);
		const codeEnd =
			line === EDUMAPS_CODE_FENCE
				? findEdumapsLineAfter(this.lines, this.index, EDUMAPS_CODE_FENCE, this.missingEnds)
				: -1;

		if (codeEnd !== -1) {
			// The lines of a code block are not markup.
			this.textLines.push(...this.lines.slice(this.index, codeEnd + 1));
			this.index = codeEnd + 1;
		} else if (widget !== undefined && widgetEnd !== -1) {
			const entries = this.lines
				.slice(this.index + 1, widgetEnd)
				.map((entry) => toEntryText(entry))
				.filter((entry) => entry !== '' && !isEdumapsEditorNote(entry));
			const html = entries.length > 0 ? widget.toHtml?.(entries) : undefined;
			this.addElement(toNotSupported(widget.kind, html));
			this.index = widgetEnd + 1;
		} else if (!(this.isStartOfParagraph() && this.mapParagraphWithAddress())) {
			this.mapTextLine(this.lines[this.index]);
			this.index += 1;
		}
	}

	private findWidgetEnd(widget: Widget, startLine: string): number {
		const ends = widget.isStartTagAlsoEnd === true ? [widget.end, startLine] : [widget.end];
		const foundEnds = ends
			.map((end) => findEdumapsLineAfter(this.lines, this.index, end, this.missingEnds))
			.filter((endIndex) => endIndex !== -1);
		const widgetEnd = foundEnds.length > 0 ? Math.min(...foundEnds) : -1;

		return widgetEnd;
	}

	private isStartOfParagraph(): boolean {
		const isStartOfParagraph = this.index === 0 || this.lines[this.index - 1].trim() === '';

		return isStartOfParagraph;
	}

	// In Edumaps, an address as the first word of a paragraph is a file, a team text or a link with a preview. The
	// other text of the paragraph is its caption. Gives false when the paragraph does not start with an address.
	private mapParagraphWithAddress(): boolean {
		const [address, ...firstCaptionWords] = this.lines[this.index].trim().split(SPACES);
		const url = toUrl(address);
		if (url === undefined) {
			return false;
		}
		this.index += 1;
		const firstCaptionLine = firstCaptionWords.join(' ');

		// The first line of the caption is the name of a file. The other lines of the caption stay as text.
		const nameOfAddress = toFileNameOfAddress(url);
		if (nameOfAddress !== undefined) {
			const caption = firstCaptionLine === '' ? this.takeCaptionLine() : firstCaptionLine;
			const extension = nameOfAddress.slice(nameOfAddress.lastIndexOf('.')).toLowerCase();
			const captionWithoutType = toCaptionWithoutType(caption, extension);
			this.addElement({
				type: IntermediateElementType.FILE,
				name: toFileName(caption, nameOfAddress, extension),
				url: url.href,
				...(captionWithoutType !== '' && { caption: captionWithoutType }),
			});
		} else if (url.hostname === EDUMAPS_TEAM_TEXT_HOST) {
			const textUrl = toTeamTextExportUrl(url);
			this.addElement({
				type: IntermediateElementType.COLLABORATIVE_TEXT,
				url: url.href,
				...(textUrl !== undefined && { textUrl }),
			});
		} else {
			this.addElement({ type: IntermediateElementType.LINK, url: url.href });
		}
		if (nameOfAddress === undefined && firstCaptionLine !== '') {
			this.mapTextLine(firstCaptionLine);
		}

		return true;
	}

	// Gives the first line of the paragraph that is not an editor note, and goes to the line after it.
	private takeCaptionLine(): string {
		for (; this.index < this.lines.length; this.index += 1) {
			const line = this.lines[this.index].trim();
			if (line === '') {
				break;
			}
			if (!isEdumapsEditorNote(line)) {
				this.index += 1;

				return line;
			}
		}

		return '';
	}

	// A QR code and a countdown are no text. They come after the block of text that contains them, so a spoiler, a
	// table or a format around them stays whole. A line with only widgets belongs to the line before it.
	private mapTextLine(line: string): void {
		const widgets = line.match(WIDGET_IN_LINE) ?? [];
		// A space stays only between two words, so a format mark next to a widget still touches its text.
		const text = line.replace(WIDGETS_IN_LINE, (match: string, offset: number) => {
			const isBetweenSpaces = SPACE_AT_START.test(match) && SPACE_AT_END.test(match);
			const isBetweenWords =
				SPACE.test(match) &&
				WORD_CHARACTER.test(line.charAt(offset - 1)) &&
				WORD_CHARACTER.test(line.charAt(offset + match.length));
			const replacement = isBetweenSpaces || isBetweenWords ? ' ' : '';

			return replacement;
		});
		const hasText = widgets.length === 0 || text.trim() !== '';
		const textLine = hasText ? this.textLines.length : Math.max(this.textLines.length - 1, 0);
		for (const widget of widgets) {
			const qrCodeContent = QR_CODE_WIDGET.exec(widget)?.[1].trim();
			if (qrCodeContent === '') {
				continue;
			}
			const element: IntermediateElement =
				qrCodeContent === undefined
					? toNotSupported(EdumapsNotSupportedKind.COUNTDOWN)
					: { type: IntermediateElementType.QR_CODE, content: qrCodeContent };
			this.widgetsOfText.push({ textLine, element });
		}
		if (hasText) {
			this.textLines.push(text);
		}
	}

	private addElement(element: IntermediateElement): void {
		this.endText();
		this.elements.push(element);
	}

	// Lines of text that follow each other are one text element. A block with widgets ends the text element.
	private endText(): void {
		const blocks = convertEdumapsMarkupToBlocks(this.textLines);
		const isReadAloud = hasEdumapsReadAloud(this.textLines);
		let html = '';
		let widgetIndex = 0;
		// A widget on a line before the first block, for example after a blank line, belongs to no block.
		while (
			widgetIndex < this.widgetsOfText.length &&
			this.widgetsOfText[widgetIndex].textLine < (blocks[0]?.firstLine ?? 0)
		) {
			this.elements.push(this.widgetsOfText[widgetIndex].element);
			widgetIndex += 1;
		}
		blocks.forEach((block, blockIndex) => {
			html += block.html;
			const nextBlockStart = blocks[blockIndex + 1]?.firstLine ?? this.textLines.length;
			const widgetsOfBlockStart = widgetIndex;
			while (widgetIndex < this.widgetsOfText.length && this.widgetsOfText[widgetIndex].textLine < nextBlockStart) {
				widgetIndex += 1;
			}
			if (widgetIndex > widgetsOfBlockStart) {
				this.addText(html, isReadAloud);
				html = '';
				this.elements.push(
					...this.widgetsOfText.slice(widgetsOfBlockStart, widgetIndex).map((widget) => widget.element)
				);
			}
		});
		this.addText(html, isReadAloud);
		this.elements.push(...this.widgetsOfText.slice(widgetIndex).map((widget) => widget.element));
		this.textLines = [];
		this.widgetsOfText = [];
	}

	private addText(html: string, isReadAloud: boolean): void {
		if (html !== '') {
			this.elements.push({
				type: IntermediateElementType.TEXT,
				html,
				...(isReadAloud && { readAloud: true }),
			});
		}
	}
}

// Maps the content of a box to elements, in the order of the source. A QR code or a countdown comes after the text
// block that contains it. The function does not throw.
export const mapEdumapsContent = (content: string): IntermediateElement[] => {
	const elements = new BoxContent(content.split(LINE_BREAK)).map();

	return elements;
};
