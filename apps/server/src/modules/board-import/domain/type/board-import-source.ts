// A source has a share link or the content of an export file. See ADR 0020.
export interface BoardImportSource {
	type: string;
	link?: string;
	// Only the worker loads the content, when it starts an attempt.
	content?: string;
}
