import { CurrentUser, ICurrentUser, JwtAuthentication } from '@infra/auth-guard';
import { Body, Controller, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import { ApiNoContentResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { SendRegistrationEmailsBodyParams } from './dto/send-registration-emails.body.params';
import { type RegistrationEmailFeathersApp, UserRegistrationEmailUc } from './user-registration-email.uc';

@ApiTags('User')
@JwtAuthentication()
@Controller('user/registration-emails')
export class UserRegistrationEmailController {
	constructor(private readonly registrationEmailUc: UserRegistrationEmailUc) {}

	@Post()
	@HttpCode(HttpStatus.NO_CONTENT)
	@ApiNoContentResponse({ description: 'Registration emails processed' })
	public async sendRegistrationEmails(
		@CurrentUser() currentUser: ICurrentUser,
		@Body() params: SendRegistrationEmailsBodyParams,
		@Req() request: Request
	): Promise<void> {
		const feathersApp = request.app.get('feathersApp') as RegistrationEmailFeathersApp;
		await this.registrationEmailUc.sendForSchool(feathersApp, currentUser.userId, params.userIds);
	}
}
