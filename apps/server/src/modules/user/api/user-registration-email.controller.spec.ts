import { createMock } from '@golevelup/ts-jest';
import { type ICurrentUser } from '@infra/auth-guard';
import { type UserRegistrationEmailUc } from './user-registration-email.uc';
import { type SchoolUserAdministrationUc } from './school-user-administration.uc';
import { UserRegistrationEmailController } from './user-registration-email.controller';
import { type CreateSchoolUserBodyParams } from './dto/create-school-user.body.params';
import { type SendRegistrationEmailsBodyParams } from './dto/send-registration-emails.body.params';
import { CreateSchoolUserResponse, SchoolUserInvitationOutcome } from './dto/create-school-user.response';
import { type User } from '../repo';

describe(UserRegistrationEmailController.name, () => {
	const setup = () => {
		const registrationEmailUc = createMock<UserRegistrationEmailUc>();
		const schoolUserAdministrationUc = createMock<SchoolUserAdministrationUc>();
		const controller = new UserRegistrationEmailController(registrationEmailUc, schoolUserAdministrationUc);
		const currentUser = createMock<ICurrentUser>({ accountId: 'account-id' });

		return { controller, registrationEmailUc, schoolUserAdministrationUc, currentUser };
	};

	it('creates a school user for the current account', async () => {
		const { controller, schoolUserAdministrationUc, currentUser } = setup();
		const params = createMock<CreateSchoolUserBodyParams>();
		const response = new CreateSchoolUserResponse('user-id', SchoolUserInvitationOutcome.SENT);
		schoolUserAdministrationUc.create.mockResolvedValue(response);

		await expect(controller.createSchoolUser(currentUser, params)).resolves.toBe(response);

		expect(schoolUserAdministrationUc.create).toHaveBeenCalledWith(currentUser.accountId, params);
	});

	it('looks up the current actor before sending registration emails', async () => {
		const { controller, registrationEmailUc, schoolUserAdministrationUc, currentUser } = setup();
		const actor = createMock<User>();
		const params = createMock<SendRegistrationEmailsBodyParams>({ userIds: ['user-id'] });
		const response = { queued: 1, blocked: 0 };
		schoolUserAdministrationUc.findActor.mockResolvedValue(actor);
		registrationEmailUc.sendForSchool.mockResolvedValue(response);

		await expect(controller.sendRegistrationEmails(currentUser, params)).resolves.toBe(response);

		expect(schoolUserAdministrationUc.findActor).toHaveBeenCalledWith(currentUser.accountId);
		expect(registrationEmailUc.sendForSchool).toHaveBeenCalledWith(actor, params.userIds);
	});

	it('propagates actor lookup failures without sending emails', async () => {
		const { controller, registrationEmailUc, schoolUserAdministrationUc, currentUser } = setup();
		const error = new Error('Actor lookup failed');
		schoolUserAdministrationUc.findActor.mockRejectedValue(error);

		await expect(
			controller.sendRegistrationEmails(
				currentUser,
				createMock<SendRegistrationEmailsBodyParams>({ userIds: ['user-id'] })
			)
		).rejects.toBe(error);

		expect(registrationEmailUc.sendForSchool).not.toHaveBeenCalled();
	});
});
