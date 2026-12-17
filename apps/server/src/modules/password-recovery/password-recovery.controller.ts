import { FeathersServiceProvider } from '@infra/feathers';
import { BadRequestException, Body, Controller, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { PasswordRecoveryRequestBody, PasswordRecoveryResetBody } from './password-recovery.dto';

const RECOVERY_TOKEN_LIFETIME_MS = 6 * 60 * 60 * 1000;

const getErrorDetails = (error: unknown): { code?: number; message?: string; name?: string } => {
	if (typeof error !== 'object' || error === null) {
		return {};
	}
	const errorDetails = error as Record<string, unknown>;
	return {
		code: typeof errorDetails.code === 'number' ? errorDetails.code : undefined,
		message: typeof errorDetails.message === 'string' ? errorDetails.message : undefined,
		name: typeof errorDetails.name === 'string' ? errorDetails.name : undefined,
	};
};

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
			const details = getErrorDetails(error);
			if (details.code === 404 || (details.code === 400 && details.message === 'EMAIL_DOMAIN_BLOCKED')) {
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
			const recoveryDetails = recovery as Record<string, unknown>;
			const createdAt = recoveryDetails.createdAt;
			const createdAtTimestamp =
				createdAt instanceof Date ? createdAt.getTime() : typeof createdAt === 'string' ? Date.parse(createdAt) : NaN;
			const age = Date.now() - createdAtTimestamp;
			return {
				valid:
					recoveryDetails.changed === false &&
					Number.isFinite(createdAtTimestamp) &&
					age >= 0 &&
					age < RECOVERY_TOKEN_LIFETIME_MS,
			};
		} catch (error) {
			if (getErrorDetails(error).code === 404) {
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
			if (getErrorDetails(error).name === 'SilentError') {
				throw new BadRequestException('The recovery link is invalid, expired, or has already been used.');
			}
			throw error;
		}
	}
}
