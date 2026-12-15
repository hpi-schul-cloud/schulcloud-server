import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayUnique, IsArray, IsInt, IsMongoId, Min, ValidateIf } from 'class-validator';
import { MAX_ROOM_GROUPS } from '../../../domain/do/room-arrangement.do';
import { RoomArrangementRevisionBodyParams } from './room-arrangement-revision.body.params';

export class UpdateRoomGroupOrderBodyParams extends RoomArrangementRevisionBodyParams {
	@ValidateIf((_params: unknown, value: unknown) => value !== undefined)
	@IsInt()
	@Min(0)
	@ApiPropertyOptional({ minimum: 0 })
	ungroupedIndex?: number;

	@IsArray()
	@ArrayMaxSize(MAX_ROOM_GROUPS)
	@ArrayUnique()
	@IsMongoId({ each: true })
	// No uniqueItems in the schema: generated clients turn it into a Set, which loses the order and serializes to {}.
	@ApiProperty({
		description: 'All group ids of the arrangement in their new order. Each id may occur only once.',
		type: [String],
		maxItems: MAX_ROOM_GROUPS,
		required: true,
		nullable: false,
	})
	groupIds!: string[];
}
