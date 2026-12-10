import { RoleName } from '@modules/role';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SanitizeHtml } from '@shared/controller/transformer';
import { IsBoolean, IsEmail, IsIn, IsISO8601, IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class CreateSchoolUserBodyParams {
	@ApiProperty()
	@IsString()
	@IsNotEmpty()
	@SanitizeHtml()
	public firstName!: string;

	@ApiProperty()
	@IsString()
	@IsNotEmpty()
	@SanitizeHtml()
	public lastName!: string;

	@ApiProperty()
	@IsEmail()
	public email!: string;

	@ApiProperty({ enum: [RoleName.STUDENT, RoleName.TEACHER] })
	@IsIn([RoleName.STUDENT, RoleName.TEACHER])
	public role!: RoleName.STUDENT | RoleName.TEACHER;

	@ApiPropertyOptional({ type: String, format: 'date-time' })
	@IsOptional()
	@IsISO8601({ strict: true })
	public birthday?: string;

	@ApiPropertyOptional({ default: false })
	@IsOptional()
	@IsBoolean()
	public sendRegistration?: boolean;
}
