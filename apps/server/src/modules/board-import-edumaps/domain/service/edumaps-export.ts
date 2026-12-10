export enum EdumapsExportError {
	NOT_JSON = 'not-json',
	FORMAT_VERSION_NOT_SUPPORTED = 'format-version-not-supported',
	MAP_TITLE_MISSING = 'map-title-missing',
}

export type EdumapsObject = Record<string, unknown>;

export interface EdumapsExport {
	title: string;
	mapdata: EdumapsObject;
	// The columns of the map. Entries that are not objects are left out.
	paths: EdumapsObject[];
	// The drawings on the surface of the map. They are not part of a column or box.
	arrows: EdumapsObject[];
	labels: EdumapsObject[];
}

const SUPPORTED_FORMAT_VERSIONS = new Set<unknown>([2, 3]);

const isEdumapsObject = (value: unknown): value is EdumapsObject =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

const parseJson = (content: string): { value: unknown } | undefined => {
	try {
		const value: unknown = JSON.parse(content);

		return { value };
	} catch {
		return undefined;
	}
};

export const toEdumapsObjects = (value: unknown): EdumapsObject[] =>
	Array.isArray(value) ? value.filter(isEdumapsObject) : [];

// Checks only the format version and the title. Other fields of the export are not checked.
export const parseEdumapsExport = (content: string): EdumapsExport | EdumapsExportError => {
	const parsed = parseJson(content);
	if (!parsed) {
		return EdumapsExportError.NOT_JSON;
	}

	const json = parsed.value;
	if (!isEdumapsObject(json)) {
		return EdumapsExportError.FORMAT_VERSION_NOT_SUPPORTED;
	}
	if (!SUPPORTED_FORMAT_VERSIONS.has(json.formatversion)) {
		return EdumapsExportError.FORMAT_VERSION_NOT_SUPPORTED;
	}

	const mapdata = isEdumapsObject(json.mapdata) ? json.mapdata : {};
	const { title } = mapdata;
	if (typeof title !== 'string' || title.trim() === '') {
		return EdumapsExportError.MAP_TITLE_MISSING;
	}

	const edumapsExport: EdumapsExport = {
		title,
		mapdata,
		paths: toEdumapsObjects(json.paths),
		arrows: toEdumapsObjects(json.arrows),
		labels: toEdumapsObjects(json.labels),
	};

	return edumapsExport;
};

export const isEdumapsExportError = (result: EdumapsExport | EdumapsExportError): result is EdumapsExportError =>
	typeof result === 'string';
