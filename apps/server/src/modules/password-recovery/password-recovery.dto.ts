import { passwordPattern } from '@modules/account/domain/do/password-pattern';
import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, Matches } from 'class-validator';

export class PasswordRecoveryRequestBody {
	@ApiProperty()
	@IsString()
	@IsNotEmpty()
	username!: string;
}

export class PasswordRecoveryTokenBody {
	@ApiProperty()
	@IsString()
	@IsNotEmpty()
	token!: string;
}

export class PasswordRecoveryResetBody extends PasswordRecoveryTokenBody {
	@ApiProperty()
	@IsString()
	@IsNotEmpty()
	@Matches(passwordPattern)
	password!: string;
}
