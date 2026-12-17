import { FeathersServiceProvider } from '@infra/feathers';
import { BadRequestException, Body, Controller, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { PasswordRecoveryRequestBody, PasswordRecoveryResetBody } from './password-recovery.dto';

const RECOVERY_TOKEN_LIFETIME_MS = 6 * 60 * 60 * 1000;

@ApiTags('Password Recovery')
@Controller('password-recovery')
export class PasswordRecoveryController {
	constructor(private readonly feathersServiceProvider: FeathersServiceProvider) {}

	@Post()
	@HttpCode(HttpStatus.OK)
	@ApiOperation({ summary: 'Request a password recovery email' })
	@ApiResponse({ status: HttpStatus.OK, description: 'The request was accepted.' })
	public async requestRecovery(@Body() body: PasswordRecoveryRequestBody): Promise<void> {
		const username = body.username.trim().toLowerCase();
		try {
			await this.feathersServiceProvider.getService('passwordRecovery').create({ username });
		} catch (error) {
			// Keep the response identical when no account can receive a recovery email.
			if (
				typeof error === 'object' &&
				error !== null &&
				'code' in error &&
				((error.code === 404) || (error.code === 400 && 'message' in error && error.message === 'EMAIL_DOMAIN_BLOCKED'))
			) {
				return;
			}
			throw error;
		}
	}

	@Get(':token')
	@HttpCode(HttpStatus.OK)
	@ApiOperation({ summary: 'Check whether a password recovery token is usable' })
	@ApiResponse({ status: HttpStatus.OK, schema: { example: { valid: true } } })
	public async checkToken(@Param('token') token: string): Promise<{ valid: boolean }> {
		try {
			const recovery = await this.feathersServiceProvider.getService('passwordRecovery').get(token);
			if (!recovery || Array.isArray(recovery)) {
				return { valid: false };
			}
			const age = Date.now() - Date.parse(recovery.createdAt);
			return { valid: recovery.changed === false && age >= 0 && age < RECOVERY_TOKEN_LIFETIME_MS };
		} catch (error) {
			if (typeof error === 'object' && error !== null && 'code' in error && error.code === 404) {
				return { valid: false };
			}
			throw error;
		}
	}

	@Post('reset')
	@HttpCode(HttpStatus.NO_CONTENT)
	@ApiOperation({ summary: 'Set a new password with a recovery token' })
	@ApiResponse({ status: HttpStatus.NO_CONTENT, description: 'The password was changed.' })
	public async resetPassword(@Body() body: PasswordRecoveryResetBody): Promise<void> {
		try {
			await this.feathersServiceProvider.getService('passwordRecovery/reset').create({
				resetId: body.token,
				password: body.password,
			});
		} catch (error) {
			if (typeof error === 'object' && error !== null && 'name' in error && error.name === 'SilentError') {
				throw new BadRequestException('The recovery link is invalid, expired, or has already been used.');
			}
			throw error;
		}
	}
}
