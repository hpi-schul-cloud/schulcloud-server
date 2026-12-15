import { isJsonObject, type JsonObject, toJsonObject, toJsonObjects } from '@modules/board-import';

export enum EdumapsExportError {
	NOT_JSON = 'not-json',
	FORMAT_VERSION_NOT_SUPPORTED = 'format-version-not-supported',
	MAP_TITLE_MISSING = 'map-title-missing',
}

export interface EdumapsExport {
	title: string;
	mapdata: JsonObject;
	// The columns of the map. Entries that are not objects are left out.
	paths: JsonObject[];
	// The drawings on the surface of the map. They are not part of a column or box.
	arrows: JsonObject[];
	labels: JsonObject[];
}

const SUPPORTED_FORMAT_VERSIONS = new Set<unknown>([2, 3]);

const parseJson = (content: string): { value: unknown } | undefined => {
	try {
		const value: unknown = JSON.parse(content);

		return { value };
	} catch {
		return undefined;
	}
};

// Checks only the format version and the title. Other fields of the export are not checked.
export const parseEdumapsExport = (content: string): EdumapsExport | EdumapsExportError => {
	const parsed = parseJson(content);
	if (!parsed) {
		return EdumapsExportError.NOT_JSON;
	}

	const json = parsed.value;
	if (!isJsonObject(json)) {
		return EdumapsExportError.FORMAT_VERSION_NOT_SUPPORTED;
	}
	if (!SUPPORTED_FORMAT_VERSIONS.has(json.formatversion)) {
		return EdumapsExportError.FORMAT_VERSION_NOT_SUPPORTED;
	}

	const mapdata = toJsonObject(json.mapdata);
	const { title } = mapdata;
	if (typeof title !== 'string' || title.trim() === '') {
		return EdumapsExportError.MAP_TITLE_MISSING;
	}

	const edumapsExport: EdumapsExport = {
		title,
		mapdata,
		paths: toJsonObjects(json.paths),
		arrows: toJsonObjects(json.arrows),
		labels: toJsonObjects(json.labels),
	};

	return edumapsExport;
};

export const isEdumapsExportError = (result: EdumapsExport | EdumapsExportError): result is EdumapsExportError =>
	typeof result === 'string';
