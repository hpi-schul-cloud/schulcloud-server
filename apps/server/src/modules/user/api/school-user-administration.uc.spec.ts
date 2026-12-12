import { createMock } from '@golevelup/ts-jest';
import { type Account, type AccountService } from '@modules/account';
import { RoleName, type RoleService } from '@modules/role';
import type { Role } from '@modules/role/repo';
import { type SchoolService } from '@modules/school';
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

	const setup = (permissions: Permission[] = [Permission.STUDENT_CREATE]) => {
		const actor = createMock<User>({
			id: 'actor',
			school: { id: 'school' },
			getRoles: () => [createMock<Role>({ name: RoleName.TEACHER, resolvePermissions: () => permissions })],
		});
		const created = createMock<User>({ id: 'created-user' });
		const accountService = createMock<AccountService>();
		accountService.findById.mockResolvedValue(createMock<Account>({ userId: actor.id }));
		const schoolService = createMock<SchoolService>();
		schoolService.getUserCreationRules.mockResolvedValue({ externallyManaged: false, permissionOverrides: {} });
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
			userService,
			userRepo,
			registration,
			createMock<SchoolUserAdministrationConfig>({ blockDisposableEmail: false })
		);
		return { uc, actor, created, registration, schoolService, userService };
	};

	it('uses the role-specific create permission alone for inline invitations', async () => {
		const { uc, actor, created, registration, userService } = setup();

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
		expect(registration.send).toHaveBeenCalledWith([created]);
	});

	it('rejects list-only callers before creating a user', async () => {
		const { uc, userService } = setup([Permission.STUDENT_LIST]);

		await expect(uc.create(accountId, params)).rejects.toThrow(ForbiddenException);
		expect(userService.save).not.toHaveBeenCalled();
	});

	it.each<[CreateSchoolUserBodyParams['role'], Permission, boolean | null]>([
		[RoleName.STUDENT, Permission.STUDENT_CREATE, false],
		[RoleName.STUDENT, Permission.STUDENT_CREATE, null],
		[RoleName.TEACHER, Permission.TEACHER_CREATE, null],
	])('denies %s creation when the school override for %s is %s', async (role, permission, override) => {
		const { uc, registration, schoolService, userService } = setup([permission]);
		schoolService.getUserCreationRules.mockResolvedValue({
			externallyManaged: false,
			permissionOverrides: { teacher: { [permission]: override } },
		});

		await expect(uc.create(accountId, { ...params, role })).rejects.toThrow(ForbiddenException);
		expect(userService.save).not.toHaveBeenCalled();
		expect(registration.send).not.toHaveBeenCalled();
	});

	it('allows another role to authorize creation when one role has a null override', async () => {
		const { uc, actor, schoolService, userService } = setup();
		jest
			.spyOn(actor, 'getRoles')
			.mockReturnValue([
				...actor.getRoles(),
				createMock<Role>({ name: RoleName.ADMINISTRATOR, resolvePermissions: () => [] }),
			]);
		schoolService.getUserCreationRules.mockResolvedValue({
			externallyManaged: false,
			permissionOverrides: { teacher: { STUDENT_CREATE: null }, administrator: { TEACHER_CREATE: false } },
		});

		await uc.create(accountId, { ...params, sendRegistration: false });
		expect(userService.save).toHaveBeenCalledTimes(1);
	});

	it('honors a school override granting the role permission', async () => {
		const { uc, schoolService, userService } = setup([]);
		schoolService.getUserCreationRules.mockResolvedValue({
			externallyManaged: false,
			permissionOverrides: { teacher: { STUDENT_CREATE: true } },
		});

		await uc.create(accountId, { ...params, sendRegistration: false });
		expect(userService.save).toHaveBeenCalledTimes(1);
	});

	it('rejects a school where users are managed externally', async () => {
		const { uc, schoolService, userService } = setup();
		schoolService.getUserCreationRules.mockResolvedValue({ externallyManaged: true, permissionOverrides: {} });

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
