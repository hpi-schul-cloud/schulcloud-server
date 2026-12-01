import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsMongoId, IsInt, Min, ValidateIf } from 'class-validator';
import { RoomArrangementRevisionBodyParams } from './room-arrangement-revision.body.params';

export class UpdateRoomGroupOrderBodyParams extends RoomArrangementRevisionBodyParams {
	@ValidateIf((_params: unknown, value: unknown) => value !== undefined)
	@IsInt()
	@Min(0)
	@ApiPropertyOptional({ minimum: 0 })
	ungroupedIndex?: number;

	@IsArray()
	@IsMongoId({ each: true })
	@ApiProperty({
		description: 'All group ids of the arrangement in their new order.',
		type: [String],
		required: true,
		nullable: false,
	})
	groupIds!: string[];
}
