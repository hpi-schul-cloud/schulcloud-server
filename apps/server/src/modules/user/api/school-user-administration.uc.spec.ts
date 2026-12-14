import { createMock } from '@golevelup/ts-jest';
import { type Account, type AccountService } from '@modules/account';
import { AuthorizationContextBuilder, type AuthorizationService } from '@modules/authorization';
import { RoleName, type RoleService } from '@modules/role';
import { type School, type SchoolService } from '@modules/school';
import { ForbiddenException } from '@nestjs/common';
import { Permission } from '@shared/domain/interface';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { type UserDo, type UserService } from '../domain';
import { type User, type UserMikroOrmRepo } from '../repo';
import { CreateSchoolUserBodyParams } from './dto/create-school-user.body.params';
import { SchoolUserInvitationOutcome } from './dto/create-school-user.response';
import { type SchoolUserAdministrationConfig } from './school-user-administration.config';
import { SchoolUserAdministrationUc } from './school-user-administration.uc';
import { type UserRegistrationEmailUc } from './user-registration-email.uc';

describe(SchoolUserAdministrationUc.name, () => {
	const accountId = 'account';
	const params = {
		firstName: 'First',
		lastName: 'Last',
		email: 'NEW@EXAMPLE.ORG',
		role: RoleName.STUDENT as const,
		sendRegistration: true,
	};

	const setup = () => {
		const actor = createMock<User>({
			id: 'actor',
			school: { id: 'school' },
		});
		const created = createMock<User>({ id: 'created-user' });
		const accountService = createMock<AccountService>();
		accountService.findById.mockResolvedValue(createMock<Account>({ userId: actor.id }));
		const schoolService = createMock<SchoolService>();
		const school = createMock<School>({ id: actor.school.id, hasExternalUserManagement: () => false });
		schoolService.getSchoolById.mockResolvedValue(school);
		const authorizationService = createMock<AuthorizationService>();
		authorizationService.hasPermission.mockReturnValue(true);
		const roleService = createMock<RoleService>();
		roleService.findByName.mockResolvedValue({ id: 'student-role', name: RoleName.STUDENT });
		const userService = createMock<UserService>();
		userService.findByEmail.mockResolvedValue([]);
		userService.save.mockResolvedValue(createMock<UserDo>({ id: created.id }));
		const userRepo = createMock<UserMikroOrmRepo>();
		userRepo.findById.mockResolvedValueOnce(actor).mockResolvedValueOnce(created);
		const registration = createMock<UserRegistrationEmailUc>();
		registration.send.mockResolvedValue({ queued: 1, blocked: 0 });
		const uc = new SchoolUserAdministrationUc(
			accountService,
			roleService,
			schoolService,
			authorizationService,
			userService,
			userRepo,
			registration,
			createMock<SchoolUserAdministrationConfig>({ blockDisposableEmail: false })
		);
		return { uc, actor, created, registration, authorizationService, school, schoolService, userService };
	};

	it('checks student creation permission before sending an inline invitation', async () => {
		const { uc, actor, created, registration, authorizationService, school, userService } = setup();

		await expect(uc.create(accountId, params)).resolves.toEqual({
			id: created.id,
			invitation: SchoolUserInvitationOutcome.SENT,
		});
		expect(userService.save).toHaveBeenCalledWith(
			expect.objectContaining({
				email: 'new@example.org',
				schoolId: actor.school.id,
				roles: [{ id: 'student-role', name: RoleName.STUDENT }],
			})
		);
		expect(authorizationService.hasPermission).toHaveBeenCalledWith(
			actor,
			school,
			AuthorizationContextBuilder.createSchoolUser(Permission.STUDENT_CREATE)
		);
		expect(registration.send).toHaveBeenCalledWith([created]);
	});

	it('does not create a user or send an invitation when authorization fails', async () => {
		const { uc, authorizationService, registration, userService } = setup();
		authorizationService.hasPermission.mockReturnValue(false);

		await expect(uc.create(accountId, params)).rejects.toThrow(ForbiddenException);
		expect(userService.save).not.toHaveBeenCalled();
		expect(registration.send).not.toHaveBeenCalled();
	});

	it('rejects a school where users are managed externally', async () => {
		const { uc, schoolService, userService } = setup();
		schoolService.getSchoolById.mockResolvedValue(createMock<School>({ hasExternalUserManagement: () => true }));

		await expect(uc.create(accountId, params)).rejects.toThrow(ForbiddenException);
		expect(userService.save).not.toHaveBeenCalled();
	});

	it('reports partial success when mail fails after persistence', async () => {
		const { uc, created, registration, userService } = setup();
		registration.send.mockRejectedValue(new Error('Mail service unavailable'));

		await expect(uc.create(accountId, params)).resolves.toEqual({
			id: created.id,
			invitation: SchoolUserInvitationOutcome.FAILED,
		});
		expect(userService.save).toHaveBeenCalledTimes(1);
	});

	it('reports the invitation as failed when the created user’s email is blocked', async () => {
		const { uc, created, registration, userService } = setup();
		registration.send.mockResolvedValue({ queued: 0, blocked: 1 });

		await expect(uc.create(accountId, params)).resolves.toEqual({
			id: created.id,
			invitation: SchoolUserInvitationOutcome.FAILED,
		});
		expect(userService.save).toHaveBeenCalledTimes(1);
	});

	it('cleans names and rejects a name emptied by sanitation', () => {
		const sanitized = plainToInstance(CreateSchoolUserBodyParams, {
			...params,
			firstName: '<b>First</b>',
			lastName: '<i>Last</i>',
		});
		expect(validateSync(sanitized)).toEqual([]);
		expect(sanitized).toMatchObject({ firstName: 'First', lastName: 'Last' });

		const invalid = plainToInstance(CreateSchoolUserBodyParams, { ...params, firstName: '<img>' });
		expect(validateSync(invalid)).toEqual([expect.objectContaining({ property: 'firstName' })]);
	});
});
