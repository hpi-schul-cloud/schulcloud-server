import { type Marks } from './board-import-source-formats';

// A part of a line with one set of marks. A run without marks is a line break.
export interface Run {
	text: string;
	marks?: Marks;
}

const COLLAPSIBLE_SPACE = /[ \t\n\r\f]+/g;
const INDENTATION = /(^ +)|( {2,})/g;
const NO_BREAK_SPACE = '\u00a0';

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

export const isLineBreak = (run: Run | undefined): boolean => run !== undefined && run.marks === undefined;

export const appendLineBreak = (runs: Run[]): void => {
	runs.push({ text: '' });
};

export const appendText = (runs: Run[], text: string, marks: Marks): void => {
	if (text === '') {
		return;
	}

	const last = runs.at(-1);
	if (last?.marks !== undefined && hasSameMarks(last.marks, marks)) {
		last.text += text;
	} else {
		runs.push({ text, marks });
	}
};

// Changes the spaces and line breaks of the markup in the way a browser shows them.
export const collapseSpaces = (sourceText: string, runs: Run[]): string => {
	const last = runs.at(-1);
	const isAfterSpace = last?.marks === undefined || last.text.endsWith(' ');
	const collapsedText = sourceText.replace(COLLAPSIBLE_SPACE, ' ');
	const text = isAfterSpace && collapsedText.startsWith(' ') ? collapsedText.slice(1) : collapsedText;

	return text;
};

// HTML outside of pre collapses spaces, so the indentation is kept with spaces that do not break.
export const toPreformattedLines = (sourceText: string): string[] => {
	const lines = sourceText
		.split(/\r?\n/)
		.map((line) =>
			line.replaceAll('\t', '    ').replace(INDENTATION, (spaces) => NO_BREAK_SPACE.repeat(spaces.length))
		);

	return lines;
};

const escapeHtml = (text: string): string => {
	const escaped = text
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;')
		.replaceAll(NO_BREAK_SPACE, '&nbsp;');

	return escaped;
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

export const serializeRuns = (runs: Run[]): string => runs.map((run) => serializeRun(run)).join('');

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
export const trimRuns = (runs: Run[]): Run[] => {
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
