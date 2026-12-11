import { RoomGroupNameInvalidError } from '../error/room-group-name-invalid.error';
import { RoomGroupNameInvalidReason } from '../type/room-arrangement';

export const ROOM_GROUP_NAME_MAX_LENGTH = 100;

const INVALID_CHARACTERS = /[\p{Cc}\p{Zl}\p{Zp}]/u;
// Bidi embeddings, overrides (U+202A-U+202E) and isolates (U+2066-U+2069) are removed. Other format characters, such
// as the zero width joiner of emoji sequences, are kept inside a name but trimmed at its ends like white space.
const BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/gu;
const EDGE_WHITESPACE = /^[\s\p{Cf}]+|[\s\p{Cf}]+$/gu;
const FORMAT_CHARACTERS = /\p{Cf}/gu;
// Hangul fillers and the braille blank are letters or symbols that render empty.
const INVISIBLE_CHARACTERS = /[\p{Cf}\p{M}\s\u115F\u1160\u3164\uFFA0\u2800]/gu;

export const normalizeRoomGroupName = (rawName: string): string => {
	const normalized = rawName.normalize('NFC').replace(BIDI_CONTROLS, '').replace(EDGE_WHITESPACE, '');

	if (normalized.replace(INVISIBLE_CHARACTERS, '').length === 0) {
		throw new RoomGroupNameInvalidError(RoomGroupNameInvalidReason.REQUIRED);
	}

	if (INVALID_CHARACTERS.test(normalized)) {
		throw new RoomGroupNameInvalidError(RoomGroupNameInvalidReason.INVALID_CHARACTERS);
	}

	if ([...normalized].length > ROOM_GROUP_NAME_MAX_LENGTH) {
		throw new RoomGroupNameInvalidError(RoomGroupNameInvalidReason.TOO_LONG);
	}

	return normalized;
};

// Names that look the same are duplicates: case, format characters and runs of white space are ignored.
const toComparableName = (name: string): string =>
	name.replace(FORMAT_CHARACTERS, '').replace(/\s+/gu, ' ').trim().toLowerCase();

export const isSameRoomGroupName = (a: string, b: string): boolean => toComparableName(a) === toComparableName(b);
