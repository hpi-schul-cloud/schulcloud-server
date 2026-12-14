// The body limit of the import API is derived from this value. The limit must also stay below proxy-body-size of the
// ingress (api-ingress.yml.j2 of the Ansible role), which is a fixed value.
export const BOARD_IMPORT_FILE_MAX_SIZE_IN_BYTES = 2 * 1024 * 1024;

export interface BoardImportFileDefinition {
	// At most BOARD_IMPORT_FILE_MAX_SIZE_IN_BYTES.
	readonly maxSizeInBytes: number;
	// The hosts of the source, with the same notation as boardHosts. The import reads no link to them. A user who gives
	// such a link gets the hint to use the export file.
	readonly linkHosts: readonly string[];
	// Throws BoardImportFileRejectedLoggableException when the content is not an export that the source can import.
	check(content: string): void;
}

export interface BoardImportSourceDefinition {
	readonly type: string;
	// A host name in lowercase, or "*." plus a domain for all its subdomains.
	readonly boardHosts: readonly string[];
	// The hosts that the files of a board come from, with the same notation. See ADR 0019.
	readonly fileHosts: readonly string[];
	// The key of the switch of the source in the runtime config of the server.
	readonly switchKey: string;
	// Set when the import of the source starts with an export file and not with a share link. See ADR 0020.
	readonly importFile?: BoardImportFileDefinition;
}
