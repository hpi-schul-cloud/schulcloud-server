export enum EdumapsExportError {
	NOT_JSON = 'not-json',
	FORMAT_VERSION_NOT_SUPPORTED = 'format-version-not-supported',
	MAP_TITLE_MISSING = 'map-title-missing',
}

export interface EdumapsExport {
	title: string;
}

const SUPPORTED_FORMAT_VERSION = 2;

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

const parseJson = (content: string): { value: unknown } | undefined => {
	try {
		const value: unknown = JSON.parse(content);

		return { value };
	} catch {
		return undefined;
	}
};

// Reads only the fields that the import uses. Other fields of the export are not checked.
export const parseEdumapsExport = (content: string): EdumapsExport | EdumapsExportError => {
	const parsed = parseJson(content);
	if (!parsed) {
		return EdumapsExportError.NOT_JSON;
	}

	const json = parsed.value;
	if (!isObject(json)) {
		return EdumapsExportError.FORMAT_VERSION_NOT_SUPPORTED;
	}
	if (json.formatversion !== SUPPORTED_FORMAT_VERSION) {
		return EdumapsExportError.FORMAT_VERSION_NOT_SUPPORTED;
	}

	const title = isObject(json.mapdata) ? json.mapdata.title : undefined;
	if (typeof title !== 'string' || title.trim() === '') {
		return EdumapsExportError.MAP_TITLE_MISSING;
	}

	const edumapsExport: EdumapsExport = { title };

	return edumapsExport;
};

export const isEdumapsExportError = (result: EdumapsExport | EdumapsExportError): result is EdumapsExportError =>
	typeof result === 'string';
