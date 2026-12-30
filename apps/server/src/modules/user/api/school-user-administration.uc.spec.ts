import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { type Account, type AccountService } from '@modules/account';
import { AuthorizationContextBuilder, type AuthorizationService } from '@modules/authorization';
import { RoleName, type RoleService } from '@modules/role';
import { type School, type SchoolService } from '@modules/school';
import { BadRequestException, ForbiddenException, NotFoundException, UnauthorizedException } from '@nestjs/common';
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

// MikroORM 7 types are too deep for DeepPartial<User> (TS2589)
const createUserMock = (partial: object): DeepMocked<User> => createMock<User>(partial as never);

describe(SchoolUserAdministrationUc.name, () => {
	const accountId = 'account';
	const params = {
		firstName: 'First',
		lastName: 'Last',
		email: 'NEW@EXAMPLE.ORG',
		role: RoleName.STUDENT as const,
		sendRegistration: true,
	};

	const setup = (configOverrides: Partial<SchoolUserAdministrationConfig> = {}) => {
		const actor = createUserMock({
			id: 'actor',
			school: { id: 'school' },
		});
		const created = createUserMock({ id: 'created-user' });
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
			createMock<SchoolUserAdministrationConfig>({ blockDisposableEmail: false, ...configOverrides })
		);
		return {
			uc,
			actor,
			created,
			registration,
			authorizationService,
			school,
			schoolService,
			userService,
			accountService,
			userRepo,
		};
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

	it('creates a student without a birthday or invitation when those options are omitted', async () => {
		const { uc, created, userService, registration } = setup();

		await expect(uc.create(accountId, { ...params, birthday: undefined, sendRegistration: false })).resolves.toEqual({
			id: created.id,
			invitation: SchoolUserInvitationOutcome.NOT_REQUESTED,
		});

		expect(userService.save).toHaveBeenCalledWith(expect.objectContaining({ birthday: undefined }));
		expect(registration.send).not.toHaveBeenCalled();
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

	it('maps a missing school to the existing permission denial', async () => {
		const { uc, schoolService, userService } = setup();
		schoolService.getSchoolById.mockRejectedValue(new NotFoundException());

		await expect(uc.create(accountId, params)).rejects.toThrow(ForbiddenException);
		expect(userService.save).not.toHaveBeenCalled();
	});

	it('propagates unexpected school lookup failures', async () => {
		const { uc, schoolService, userService } = setup();
		const error = new Error('School database unavailable');
		schoolService.getSchoolById.mockRejectedValue(error);

		await expect(uc.create(accountId, params)).rejects.toBe(error);
		expect(userService.save).not.toHaveBeenCalled();
	});

	it('rejects accounts without a user', async () => {
		const { uc, userService, accountService } = setup();
		const missingUserAccount = createMock<Account>({ userId: undefined });
		accountService.findById.mockResolvedValue(missingUserAccount);

		await expect(uc.findActor(accountId)).rejects.toThrow(UnauthorizedException);
		expect(userService.save).not.toHaveBeenCalled();
	});

	it('rejects a teacher request that includes a birthday', async () => {
		const { uc, userService } = setup();

		await expect(uc.create(accountId, { ...params, role: RoleName.TEACHER, birthday: '2000-01-01' })).rejects.toThrow(
			BadRequestException
		);
		expect(userService.save).not.toHaveBeenCalled();
	});

	it('rejects disposable email addresses when blocking is enabled', async () => {
		const { uc, userService } = setup({ blockDisposableEmail: true });

		await expect(uc.create(accountId, { ...params, email: 'blocked@mailinator.com' })).rejects.toThrow(
			BadRequestException
		);
		expect(userService.save).not.toHaveBeenCalled();
	});

	it('rejects an email already used by another user', async () => {
		const { uc, userService } = setup();
		userService.findByEmail.mockResolvedValue([createMock<UserDo>({ schoolId: 'school' })]);

		await expect(uc.create(accountId, params)).rejects.toThrow('Email already exists');
		expect(userService.save).not.toHaveBeenCalled();
	});

	it('rejects a persisted school user without an id', async () => {
		const { uc, userService, registration } = setup();
		userService.save.mockResolvedValue(createMock<UserDo>({ id: undefined }));

		await expect(uc.create(accountId, params)).rejects.toThrow('Persisted school user is missing its id');
		expect(registration.send).not.toHaveBeenCalled();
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
