import { ObjectId } from '@mikro-orm/mongodb';
import { validateSync } from 'class-validator';
import { MAX_ROOM_GROUPS } from '../../../domain/do/room-arrangement.do';
import { UpdateRoomArrangementPreferencesBodyParams } from './update-room-arrangement-preferences.body.params';
import { UpdateRoomGroupOrderBodyParams } from './update-room-group-order.body.params';

describe('room section preference validation', () => {
	it('accepts an explicit false collapse preference without other preferences', () => {
		const input = Object.assign(new UpdateRoomArrangementPreferencesBodyParams(), {
			expectedRevision: 0,
			ungroupedCollapsed: false,
		});
		expect(validateSync(input)).toEqual([]);
	});

	it.each([null, -1, 1.5, '1'])('rejects an invalid ungrouped order position %p', (ungroupedIndex) => {
		const input = Object.assign(new UpdateRoomGroupOrderBodyParams(), {
			expectedRevision: 0,
			groupIds: [],
			ungroupedIndex,
		});
		expect(validateSync(input).some((error) => error.property === 'ungroupedIndex')).toBe(true);
	});

	describe('group ids of the group order', () => {
		const buildInput = (groupIds: string[]) =>
			Object.assign(new UpdateRoomGroupOrderBodyParams(), { expectedRevision: 0, groupIds });

		it('accepts the maximum number of distinct group ids', () => {
			const groupIds = Array.from({ length: MAX_ROOM_GROUPS }, () => new ObjectId().toHexString());

			expect(validateSync(buildInput(groupIds))).toEqual([]);
		});

		it('rejects more group ids than the maximum number of groups', () => {
			const groupIds = Array.from({ length: MAX_ROOM_GROUPS + 1 }, () => new ObjectId().toHexString());

			const errors = validateSync(buildInput(groupIds));

			expect(errors).toEqual([
				expect.objectContaining({
					property: 'groupIds',
					constraints: expect.objectContaining({ arrayMaxSize: expect.any(String) }),
				}),
			]);
		});

		it('rejects duplicate group ids', () => {
			const groupId = new ObjectId().toHexString();

			const errors = validateSync(buildInput([groupId, groupId]));

			expect(errors).toEqual([
				expect.objectContaining({
					property: 'groupIds',
					constraints: expect.objectContaining({ arrayUnique: expect.any(String) }),
				}),
			]);
		});
	});

	it('continues to reject a request with no preference', () => {
		const input = Object.assign(new UpdateRoomArrangementPreferencesBodyParams(), { expectedRevision: 0 });
		expect(validateSync(input)).not.toEqual([]);
	});
});
