import { HttpStatus } from '@nestjs/common';
import { BusinessError } from '@shared/common/error';

export class RoomGroupLimitReachedError extends BusinessError {
	constructor(maxGroups: number) {
		super(
			{
				type: 'ROOM_GROUP_LIMIT_REACHED',
				title: 'Room group limit reached',
				defaultMessage: 'The user already has the maximum number of room groups.',
			},
			HttpStatus.BAD_REQUEST,
			{ maxGroups }
		);
	}
}
