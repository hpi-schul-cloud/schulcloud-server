import { passwordPattern } from '@modules/account/domain/do/password-pattern';
import { ApiProperty } from '@nestjs/swagger';
import { Transform, type TransformFnParams } from 'class-transformer';
import { IsNotEmpty, IsString, Matches } from 'class-validator';

export class PasswordRecoveryRequestBody {
	@ApiProperty()
	@Transform(({ obj, key }: TransformFnParams) => (obj as Record<string, unknown>)[key])
	@IsString()
	@IsNotEmpty()
	username!: string;
}

export class PasswordRecoveryTokenBody {
	@ApiProperty()
	@Transform(({ obj, key }: TransformFnParams) => (obj as Record<string, unknown>)[key])
	@IsString()
	@IsNotEmpty()
	token!: string;
}

export class PasswordRecoveryResetBody extends PasswordRecoveryTokenBody {
	@ApiProperty()
	@Transform(({ obj, key }: TransformFnParams) => (obj as Record<string, unknown>)[key])
	@IsString()
	@IsNotEmpty()
	@Matches(passwordPattern)
	password!: string;
}

export class PasswordRecoveryValidationResponse {
	@ApiProperty()
	valid!: boolean;
}
