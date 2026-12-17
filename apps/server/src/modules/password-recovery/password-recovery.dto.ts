import { passwordPattern } from '@modules/account/domain/do/password-pattern';
import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, Matches } from 'class-validator';

export class PasswordRecoveryRequestBody {
	@ApiProperty()
	@IsString()
	@IsNotEmpty()
	username!: string;
}

export class PasswordRecoveryResetBody {
	@ApiProperty()
	@IsString()
	@IsNotEmpty()
	token!: string;

	@ApiProperty()
	@IsString()
	@IsNotEmpty()
	@Matches(passwordPattern)
	password!: string;
}
