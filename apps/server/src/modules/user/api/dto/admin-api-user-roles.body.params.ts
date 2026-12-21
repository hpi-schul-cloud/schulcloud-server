import { RoleName } from '@modules/role';
import { ApiProperty } from '@nestjs/swagger';
import { ArrayNotEmpty, IsArray, IsEnum } from 'class-validator';

export class AdminApiUserRolesBodyParams {
	@IsArray()
	@ArrayNotEmpty()
	@IsEnum(RoleName, { each: true })
	@ApiProperty({
		description: 'The roles to assign to the user',
		isArray: true,
		enum: RoleName,
		required: true,
		nullable: false,
		enumName: 'RoleName',
	})
	roleNames!: RoleName[];
}
