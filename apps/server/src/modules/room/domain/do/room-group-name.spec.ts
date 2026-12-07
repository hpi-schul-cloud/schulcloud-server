import { RoomGroupNameInvalidError } from '../error';
import { RoomGroupNameInvalidReason } from '../type';
import { isSameRoomGroupName, normalizeRoomGroupName, ROOM_GROUP_NAME_MAX_LENGTH } from './room-group-name';

const catchError = (act: () => unknown): unknown => {
	try {
		act();
	} catch (error) {
		return error;
	}

	return undefined;
};

describe('room-group-name', () => {
	describe('normalizeRoomGroupName', () => {
		describe('when the name is valid (shared fixtures)', () => {
			it.each([
				['Informatik', 'Informatik'],
				['  Deutsch  ', 'Deutsch'],
				['Mathe  6a', 'Mathe  6a'],
				['Cafe\u0301', 'Café'],
				['Café', 'Café'],
				['a'.repeat(100), 'a'.repeat(100)],
				['😀'.repeat(100), '😀'.repeat(100)],
				['Größe Übung ä ö ü ß', 'Größe Übung ä ö ü ß'],
				['Українська мова ґ є ї', 'Українська мова ґ є ї'],
				['اللغة العربية', 'اللغة العربية'],
				['👩\u200D💻 Informatik', '👩\u200D💻 Informatik'],
				['❤\uFE0F Kunst', '❤\uFE0F Kunst'],
				['👨\u200D👩\u200D👧\u200D👦', '👨\u200D👩\u200D👧\u200D👦'],
				['Mathe\u200B6a', 'Mathe\u200B6a'],
				['\u202EInformatik\u202C', 'Informatik'],
				['\u2067עברית\u2069 6a', 'עברית 6a'],
				['  \u202A Deutsch \u202C  ', 'Deutsch'],
				['Ma\u202Bth\u202De\u2066 \u20686a', 'Mathe 6a'],
				['\u200B Mathe', 'Mathe'],
				['Mathe \u2060\u00AD', 'Mathe'],
			])('should normalize %j to %j', (rawName, expected) => {
				const result = normalizeRoomGroupName(rawName);

				expect(result).toBe(expected);
			});

			it('should count code points, so that "Café" has length 4', () => {
				const result = normalizeRoomGroupName('Cafe\u0301');

				expect([...result].length).toBe(4);
			});

			it('should accept 100 code points that need 200 UTF-16 units', () => {
				const name = '😀'.repeat(ROOM_GROUP_NAME_MAX_LENGTH);

				const result = normalizeRoomGroupName(name);

				expect(result.length).toBe(2 * ROOM_GROUP_NAME_MAX_LENGTH);
			});
		});

		describe('when the name is invalid (shared fixtures)', () => {
			it.each([
				['', RoomGroupNameInvalidReason.REQUIRED],
				['   \t ', RoomGroupNameInvalidReason.REQUIRED],
				['\u202E\u202C', RoomGroupNameInvalidReason.REQUIRED],
				[' \u2066 \u2069 ', RoomGroupNameInvalidReason.REQUIRED],
				['\u200B', RoomGroupNameInvalidReason.REQUIRED],
				['\u200D\u200C\u2060', RoomGroupNameInvalidReason.REQUIRED],
				['\u00AD', RoomGroupNameInvalidReason.REQUIRED],
				['\uFEFF', RoomGroupNameInvalidReason.REQUIRED],
				['\uFE0F', RoomGroupNameInvalidReason.REQUIRED],
				['\u0301\u0308', RoomGroupNameInvalidReason.REQUIRED],
				['\u00A0\u3000', RoomGroupNameInvalidReason.REQUIRED],
				['\u200B \u0301 \u202E', RoomGroupNameInvalidReason.REQUIRED],
				['\u3164', RoomGroupNameInvalidReason.REQUIRED],
				['\u115F\u1160 \uFFA0\u2800', RoomGroupNameInvalidReason.REQUIRED],
				['a'.repeat(101), RoomGroupNameInvalidReason.TOO_LONG],
				['😀'.repeat(101), RoomGroupNameInvalidReason.TOO_LONG],
				['Mathe\n6a', RoomGroupNameInvalidReason.INVALID_CHARACTERS],
				['Mathe\u0000', RoomGroupNameInvalidReason.INVALID_CHARACTERS],
				['Mathe\u20286a', RoomGroupNameInvalidReason.INVALID_CHARACTERS],
				['Mathe\u2029 6a', RoomGroupNameInvalidReason.INVALID_CHARACTERS],
			])('should reject %j with reason %s', (rawName, reason) => {
				const error = catchError(() => normalizeRoomGroupName(rawName));

				expect(error).toBeInstanceOf(RoomGroupNameInvalidError);
				expect(error).toMatchObject({
					code: 400,
					type: 'ROOM_GROUP_NAME_INVALID',
					details: { field: 'name', reason },
				});
			});
		});
	});

	describe('isSameRoomGroupName', () => {
		describe('when the names only differ in case', () => {
			it('should return true', () => {
				const result = isSameRoomGroupName('Informatik', 'INFORMATIK');

				expect(result).toBe(true);
			});
		});

		describe('when the names only differ in format characters', () => {
			it.each([
				['Informatik', 'Infor\u200Bmatik'],
				['Informatik', '\u2060INFORMATIK\u00AD'],
				['👩💻', '👩\u200D💻'],
				['Mathe 6a', 'Mathe \u200B 6a'],
				['Mathe 6a', 'Mathe  6a'],
			])('should treat %j and %j as the same name', (a, b) => {
				const result = isSameRoomGroupName(a, b);

				expect(result).toBe(true);
			});
		});

		describe('when the names differ', () => {
			it.each([
				['Informatik', 'Deutsch'],
				['Cafe', 'Café'],
				['❤ Kunst', '❤\uFE0F Kunst'],
			])('should treat %j and %j as different names', (a, b) => {
				const result = isSameRoomGroupName(a, b);

				expect(result).toBe(false);
			});
		});
	});
});
