import { BoardImportSourceTemporaryError } from '../error';

export type JsonObject = Record<string, unknown>;

export const isJsonObject = (value: unknown): value is JsonObject =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

export const toJsonObject = (value: unknown): JsonObject => (isJsonObject(value) ? value : {});

// Entries that are not objects are left out.
export const toJsonObjects = (value: unknown): JsonObject[] => (Array.isArray(value) ? value.filter(isJsonObject) : []);

export const toText = (value: unknown): string => (typeof value === 'string' ? value : '');

export const toOptionalText = (value: unknown): string | undefined =>
	typeof value === 'string' && value !== '' ? value : undefined;

export const toOptionalNumber = (value: unknown): number | undefined =>
	typeof value === 'number' && Number.isFinite(value) ? value : undefined;

// The error has no details of the answer, because the answer of the source can contain contents of the board.
export const parseSourceAnswer = (body: string): JsonObject => {
	let value: unknown;
	try {
		value = JSON.parse(body);
	} catch {
		throw new BoardImportSourceTemporaryError('answer is not JSON');
	}

	if (!isJsonObject(value)) {
		throw new BoardImportSourceTemporaryError('answer is no JSON object');
	}

	return value;
};
