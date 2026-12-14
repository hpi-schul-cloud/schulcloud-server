import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsMongoId } from 'class-validator';
import { BoardImportTargetType } from '../../domain';
import { BoardImportSourceInputBodyParams } from './board-import-source-input.body.params';

export class CreateBoardImportJobBodyParams extends BoardImportSourceInputBodyParams {
	@IsEnum(BoardImportTargetType)
	@ApiProperty({
		description: 'The type of the target that gets the imported board.',
		enum: BoardImportTargetType,
		enumName: 'BoardImportTargetType',
	})
	targetType!: BoardImportTargetType;

	@IsMongoId()
	@ApiProperty({ description: 'The id of the room or course that gets the imported board.' })
	targetId!: string;
}
