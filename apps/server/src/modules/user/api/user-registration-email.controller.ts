import { CurrentUser, ICurrentUser, JwtAuthentication } from '@infra/auth-guard';
import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { CreateSchoolUserBodyParams } from './dto/create-school-user.body.params';
import { CreateSchoolUserResponse } from './dto/create-school-user.response';
import { RegistrationEmailsResponse } from './dto/registration-emails.response';
import { SendRegistrationEmailsBodyParams } from './dto/send-registration-emails.body.params';
import { SchoolUserAdministrationUc } from './school-user-administration.uc';
import { UserRegistrationEmailUc } from './user-registration-email.uc';

@ApiTags('School User Administration')
@JwtAuthentication()
@Controller('users/admin')
export class UserRegistrationEmailController {
	constructor(
		private readonly registrationEmailUc: UserRegistrationEmailUc,
		private readonly schoolUserAdministrationUc: SchoolUserAdministrationUc
	) {}

	@Post('school-users')
	@ApiCreatedResponse({ type: CreateSchoolUserResponse })
	public createSchoolUser(
		@CurrentUser() currentUser: ICurrentUser,
		@Body() params: CreateSchoolUserBodyParams
	): Promise<CreateSchoolUserResponse> {
		return this.schoolUserAdministrationUc.create(currentUser.accountId, params);
	}

	@Post('registration-emails')
	@HttpCode(HttpStatus.OK)
	@ApiOkResponse({ type: RegistrationEmailsResponse })
	public async sendRegistrationEmails(
		@CurrentUser() currentUser: ICurrentUser,
		@Body() params: SendRegistrationEmailsBodyParams
	): Promise<RegistrationEmailsResponse> {
		const actor = await this.schoolUserAdministrationUc.findActor(currentUser.accountId);
		return this.registrationEmailUc.sendForSchool(actor, params.userIds);
	}
}
