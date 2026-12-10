import { ApiProperty } from '@nestjs/swagger';
import { PaginationParams } from '@shared/controller/dto';
import { IsEnum, IsMongoId } from 'class-validator';
import { BoardImportTargetType } from '../../domain';

export class BoardImportJobListQueryParams extends PaginationParams {
	@IsEnum(BoardImportTargetType)
	@ApiProperty({
		description: 'The type of the target of the import jobs.',
		enum: BoardImportTargetType,
		enumName: 'BoardImportTargetType',
	})
	targetType!: BoardImportTargetType;

	@IsMongoId()
	@ApiProperty({ description: 'The id of the room or course of the import jobs.' })
	targetId!: string;
}
