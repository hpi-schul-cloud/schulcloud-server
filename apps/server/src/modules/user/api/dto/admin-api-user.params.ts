import { ApiProperty } from '@nestjs/swagger';
import { EntityId } from '@shared/domain/types';
import { IsMongoId } from 'class-validator';

export class AdminApiUserParams {
	@IsMongoId()
	@ApiProperty({ description: 'id of the user to update' })
	id!: EntityId;
}
