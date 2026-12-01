import { validateSync } from 'class-validator';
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

	it('continues to reject a request with no preference', () => {
		const input = Object.assign(new UpdateRoomArrangementPreferencesBodyParams(), { expectedRevision: 0 });
		expect(validateSync(input)).not.toEqual([]);
	});
});
