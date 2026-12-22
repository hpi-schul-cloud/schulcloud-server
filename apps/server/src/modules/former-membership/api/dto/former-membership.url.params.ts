import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsMongoId } from 'class-validator';
import { FormerMembershipType } from '../../repo/entity/school-material-transfer-request.entity';

export class FormerMembershipUrlParams {
	@ApiProperty({ enum: ['course', 'room'], enumName: 'FormerMembershipType' })
	@IsIn(['course', 'room'])
	type!: FormerMembershipType;

	@ApiProperty({ description: 'The id of the former course or room.' })
	@IsMongoId()
	refId!: string;
}
