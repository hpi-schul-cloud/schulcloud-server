import { BadRequestException, Body, Controller, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { InvalidPasswordRecoveryTokenError } from './invalid-password-recovery-token.error';
import {
	PasswordRecoveryRequestBody,
	PasswordRecoveryResetBody,
	PasswordRecoveryTokenBody,
	PasswordRecoveryValidationResponse,
} from './password-recovery.dto';
import { PasswordRecoveryService } from './password-recovery.service';

@ApiTags('Password Recovery')
@Controller('password-recovery')
export class PasswordRecoveryController {
	constructor(private readonly passwordRecoveryService: PasswordRecoveryService) {}

	@Post()
	@HttpCode(HttpStatus.OK)
	@ApiOperation({ summary: 'Request a password recovery email' })
	@ApiResponse({ status: HttpStatus.OK, description: 'The request was accepted.' })
	public async requestRecovery(@Body() body: PasswordRecoveryRequestBody): Promise<void> {
		await this.passwordRecoveryService.requestRecovery(body.username);
	}

	@Post('validate')
	@HttpCode(HttpStatus.OK)
	@ApiOperation({ summary: 'Validate a password recovery token' })
	@ApiResponse({ status: HttpStatus.OK, type: PasswordRecoveryValidationResponse })
	public validateToken(@Body() body: PasswordRecoveryTokenBody): Promise<PasswordRecoveryValidationResponse> {
		return this.passwordRecoveryService.checkToken(body.token);
	}

	@Get(':token')
	@HttpCode(HttpStatus.OK)
	@ApiOperation({ summary: 'Check whether a password recovery token is usable', deprecated: true })
	@ApiResponse({ status: HttpStatus.OK, type: PasswordRecoveryValidationResponse })
	public checkToken(@Param('token') token: string): Promise<PasswordRecoveryValidationResponse> {
		return this.passwordRecoveryService.checkToken(token);
	}

	@Post('reset')
	@HttpCode(HttpStatus.NO_CONTENT)
	@ApiOperation({ summary: 'Set a new password with a recovery token' })
	@ApiResponse({ status: HttpStatus.NO_CONTENT, description: 'The password was changed.' })
	public async resetPassword(@Body() body: PasswordRecoveryResetBody): Promise<void> {
		try {
			await this.passwordRecoveryService.resetPassword(body.token, body.password);
		} catch (error) {
			if (error instanceof InvalidPasswordRecoveryTokenError) {
				throw new BadRequestException('The recovery link is invalid, expired, or has already been used.');
			}
			throw error;
		}
	}
}
