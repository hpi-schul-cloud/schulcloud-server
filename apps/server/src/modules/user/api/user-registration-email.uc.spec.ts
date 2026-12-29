import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { type MailService, NoDeliverableRecipientsException } from '@infra/mail';
import { type Account, type AccountService } from '@modules/account';
import { RoleName } from '@modules/role';
import { type Role } from '@modules/role/repo';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Permission } from '@shared/domain/interface';
import { type User, type UserMikroOrmRepo } from '../repo';
import { type SchoolUserAdministrationConfig } from './school-user-administration.config';
import { UserRegistrationEmailUc } from './user-registration-email.uc';

// MikroORM 7 types are too deep for DeepPartial<User> (TS2589)
const createUserMock = (partial: object): DeepMocked<User> => createMock<User>(partial as never);

describe(UserRegistrationEmailUc.name, () => {
	const setup = (role = RoleName.STUDENT) => {
		const accounts = createMock<AccountService>();
		accounts.findMultipleByUserId.mockResolvedValue([]);
		const repo = createMock<UserMikroOrmRepo>();
		repo.getOrSetRegistrationHash.mockResolvedValue('stored-token');
		const mail = createMock<MailService>();
		const uc = new UserRegistrationEmailUc(
			accounts,
			repo,
			mail,
			createMock<SchoolUserAdministrationConfig>({
				host: 'https://example.org/',
				sender: 'sender@example.org',
				title: 'Test school',
			})
		);
		const recipient = createUserMock({
			id: 'recipient',
			email: 'recipient@example.org',
			school: { id: 'school' },
			getRoles: () => [createMock<Role>({ name: role })],
			preferences: {},
		});
		return { accounts, repo, mail, uc, recipient };
	};

	it.each([
		[RoleName.STUDENT, ''],
		[RoleName.TEACHER, '/byemployee'],
	])('sends the existing registration URL for %s without putting it into the mail log', async (role, suffix) => {
		const { repo, mail, uc, recipient } = setup(role);

		await uc.send([recipient]);

		expect(mail.send).toHaveBeenCalledWith(
			expect.objectContaining({
				recipients: [recipient.email],
				mail: expect.objectContaining({
					plainTextContent: expect.stringContaining(
						`https://example.org/registration/school${suffix}?importHash=stored-token`
					),
				}),
			}),
			expect.objectContaining({ logContent: false })
		);
		expect(repo.markRegistrationMailSent).toHaveBeenCalledWith(recipient.id);
	});

	it('skips recipients who already have an account', async () => {
		const { accounts, repo, mail, uc, recipient } = setup();
		accounts.findMultipleByUserId.mockResolvedValue([createMock<Account>({ userId: recipient.id })]);

		await uc.send([recipient]);

		expect(repo.getOrSetRegistrationHash).not.toHaveBeenCalled();
		expect(mail.send).not.toHaveBeenCalled();
		expect(repo.markRegistrationMailSent).not.toHaveBeenCalled();
	});

	it('does not send for an empty recipient list', async () => {
		const { accounts, repo, mail, uc } = setup();
		const actor = createUserMock({
			school: { id: 'school' },
			getRoles: () => [createMock<Role>({ resolvePermissions: () => [Permission.STUDENT_LIST] })],
		});

		await expect(uc.sendForSchool(actor, [])).resolves.toEqual({ queued: 0, blocked: 0 });

		expect(accounts.findMultipleByUserId).not.toHaveBeenCalled();
		expect(repo.getOrSetRegistrationHash).not.toHaveBeenCalled();
		expect(mail.send).not.toHaveBeenCalled();
	});

	it('returns an empty result without looking up accounts when no users are supplied', async () => {
		const { accounts, repo, mail, uc } = setup();

		await expect(uc.send([])).resolves.toEqual({ queued: 0, blocked: 0 });

		expect(accounts.findMultipleByUserId).not.toHaveBeenCalled();
		expect(repo.getOrSetRegistrationHash).not.toHaveBeenCalled();
		expect(mail.send).not.toHaveBeenCalled();
	});

	it('rejects recipients without an email address', async () => {
		const { repo, mail, uc, recipient } = setup();
		const missingEmail = createUserMock({
			id: recipient.id,
			school: recipient.school,
			getRoles: () => recipient.getRoles(),
			email: undefined,
		});

		await expect(uc.send([missingEmail])).rejects.toThrow(BadRequestException);

		expect(repo.getOrSetRegistrationHash).not.toHaveBeenCalled();
		expect(mail.send).not.toHaveBeenCalled();
	});

	it('rejects recipients without a role', async () => {
		const { repo, mail, uc, recipient } = setup();
		const noRole = createUserMock({
			id: recipient.id,
			email: recipient.email,
			school: recipient.school,
			getRoles: () => [],
		});

		await expect(uc.send([noRole])).rejects.toThrow(BadRequestException);

		expect(repo.getOrSetRegistrationHash).not.toHaveBeenCalled();
		expect(mail.send).not.toHaveBeenCalled();
	});

	it('rejects when the registration hash cannot be stored', async () => {
		const { repo, mail, uc, recipient } = setup();
		repo.getOrSetRegistrationHash.mockResolvedValue(null);

		await expect(uc.send([recipient])).rejects.toThrow('The registration recipient changed');

		expect(mail.send).not.toHaveBeenCalled();
		expect(repo.markRegistrationMailSent).not.toHaveBeenCalled();
	});

	it('does not mark a previously sent invitation again', async () => {
		const { repo, mail, uc, recipient } = setup();
		const alreadyInvited = createUserMock({
			id: recipient.id,
			email: recipient.email,
			school: recipient.school,
			getRoles: () => recipient.getRoles(),
			preferences: { registrationMailSend: true },
		});

		await uc.send([alreadyInvited]);

		expect(mail.send).toHaveBeenCalledTimes(1);
		expect(repo.markRegistrationMailSent).not.toHaveBeenCalled();
	});

	it('keeps the send preference unchanged if delivery fails', async () => {
		const { repo, mail, uc, recipient } = setup();
		mail.send.mockRejectedValue(new Error('Mail service unavailable'));

		await expect(uc.send([recipient])).rejects.toThrow('Mail service unavailable');

		expect(repo.getOrSetRegistrationHash).toHaveBeenCalledTimes(1);
		expect(repo.markRegistrationMailSent).not.toHaveBeenCalled();
	});

	it('queues both valid emails when a blocked recipient is between them', async () => {
		const { repo, mail, uc, recipient } = setup();
		const blocked = createUserMock({
			id: 'blocked',
			email: 'blocked@example.net',
			school: recipient.school,
			getRoles: () => recipient.getRoles(),
		});
		const last = createUserMock({
			id: 'last',
			email: 'last@example.org',
			school: recipient.school,
			getRoles: () => recipient.getRoles(),
			preferences: {},
		});
		mail.send.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new NoDeliverableRecipientsException());

		await expect(uc.send([recipient, blocked, last])).resolves.toEqual({ queued: 2, blocked: 1 });

		expect(mail.send).toHaveBeenCalledTimes(3);
		expect(repo.markRegistrationMailSent.mock.calls).toEqual([[recipient.id], [last.id]]);
	});

	it('reports zero queued invitations when all recipients are blocked', async () => {
		const { repo, mail, uc, recipient } = setup();
		mail.send.mockRejectedValue(new NoDeliverableRecipientsException());

		await expect(uc.send([recipient])).resolves.toEqual({ queued: 0, blocked: 1 });

		expect(repo.markRegistrationMailSent).not.toHaveBeenCalled();
	});

	describe('school bulk invitations', () => {
		const actorWith = (...permissions: Permission[]) =>
			createUserMock({
				school: { id: 'school' },
				getRoles: () => [createMock<Role>({ resolvePermissions: () => permissions })],
			});

		it.each([
			[RoleName.STUDENT, Permission.STUDENT_LIST],
			[RoleName.TEACHER, Permission.TEACHER_LIST],
		])('allows a same-school %s with the matching list permission', async (role, permission) => {
			const { repo, mail, uc, recipient } = setup(role);
			repo.findByIds.mockResolvedValue([recipient]);

			await uc.sendForSchool(actorWith(permission), [recipient.id]);

			expect(mail.send).toHaveBeenCalledTimes(1);
		});

		it('rejects callers without either list permission before loading recipients', async () => {
			const { repo, mail, uc } = setup();
			const actor = actorWith();

			await expect(uc.sendForSchool(actor, ['recipient'])).rejects.toThrow(ForbiddenException);

			expect(repo.findByIds).not.toHaveBeenCalled();
			expect(mail.send).not.toHaveBeenCalled();
		});

		it('rejects an empty selection when caller lacks list permissions', async () => {
			const { repo, mail, uc } = setup();

			await expect(uc.sendForSchool(actorWith(), [])).rejects.toThrow(ForbiddenException);

			expect(repo.findByIds).not.toHaveBeenCalled();
			expect(mail.send).not.toHaveBeenCalled();
		});

		it('rejects a recipient id that does not resolve to a school user', async () => {
			const { repo, mail, uc } = setup();
			repo.findByIds.mockResolvedValue([]);

			await expect(uc.sendForSchool(actorWith(Permission.STUDENT_LIST), ['missing'])).rejects.toThrow(
				ForbiddenException
			);

			expect(mail.send).not.toHaveBeenCalled();
		});

		it('normalizes and deduplicates selected ids before looking them up', async () => {
			const { repo, uc, recipient } = setup();
			repo.findByIds.mockResolvedValue([recipient]);

			await uc.sendForSchool(actorWith(Permission.STUDENT_LIST), ['RECIPIENT', 'recipient']);

			expect(repo.findByIds).toHaveBeenCalledWith(['recipient'], true);
		});

		it('rejects the whole mixed batch when the caller cannot list teachers', async () => {
			const { repo, mail, uc, recipient } = setup(RoleName.STUDENT);
			const teacher = createUserMock({
				id: 'teacher',
				school: { id: 'school' },
				getRoles: () => [createMock<Role>({ name: RoleName.TEACHER })],
			});
			repo.findByIds.mockResolvedValue([recipient, teacher]);

			await expect(uc.sendForSchool(actorWith(Permission.STUDENT_LIST), [recipient.id, teacher.id])).rejects.toThrow(
				ForbiddenException
			);
			expect(repo.getOrSetRegistrationHash).not.toHaveBeenCalled();
			expect(mail.send).not.toHaveBeenCalled();
		});

		it('uses the authorized role for the invitation URL when a recipient has multiple roles', async () => {
			const { repo, mail, uc, recipient } = setup();
			const multiRole = createUserMock({
				id: recipient.id,
				email: recipient.email,
				school: recipient.school,
				getRoles: () => [createMock<Role>({ name: RoleName.TEACHER }), createMock<Role>({ name: RoleName.STUDENT })],
				preferences: {},
			});
			repo.findByIds.mockResolvedValue([multiRole]);

			await expect(uc.sendForSchool(actorWith(Permission.STUDENT_LIST), [recipient.id])).resolves.toEqual({
				queued: 1,
				blocked: 0,
			});
			expect(mail.send).toHaveBeenLastCalledWith(
				expect.objectContaining({
					mail: expect.objectContaining({
						plainTextContent: expect.stringContaining('/registration/school?importHash='),
					}),
				}),
				expect.objectContaining({ requireDelivery: true })
			);

			await uc.sendForSchool(actorWith(Permission.TEACHER_LIST), [recipient.id]);
			expect(mail.send).toHaveBeenLastCalledWith(
				expect.objectContaining({
					mail: expect.objectContaining({ plainTextContent: expect.stringContaining('/byemployee?importHash=') }),
				}),
				expect.objectContaining({ requireDelivery: true })
			);
		});

		it('skips a registered administrator-teacher and sends to the unregistered teacher in the same batch', async () => {
			const { accounts, repo, mail, uc, recipient } = setup(RoleName.TEACHER);
			const registeredTeacher = createUserMock({
				id: 'registered-teacher',
				school: recipient.school,
				getRoles: () => [
					createMock<Role>({ name: RoleName.ADMINISTRATOR }),
					createMock<Role>({ name: RoleName.TEACHER }),
				],
			});
			repo.findByIds.mockResolvedValue([registeredTeacher, recipient]);
			accounts.findMultipleByUserId.mockResolvedValue([createMock<Account>({ userId: registeredTeacher.id })]);

			await expect(
				uc.sendForSchool(actorWith(Permission.TEACHER_LIST), [registeredTeacher.id, recipient.id])
			).resolves.toEqual({ queued: 1, blocked: 0 });
			expect(mail.send).toHaveBeenCalledTimes(1);
			expect(mail.send).toHaveBeenCalledWith(
				expect.objectContaining({ recipients: [recipient.email] }),
				expect.anything()
			);
			expect(repo.getOrSetRegistrationHash).toHaveBeenCalledTimes(1);
			expect(repo.getOrSetRegistrationHash).toHaveBeenCalledWith(recipient, expect.any(String));
		});

		it('rejects a matching role from a different school before looking up accounts', async () => {
			const { accounts, repo, mail, uc } = setup();
			const foreign = createUserMock({
				id: 'foreign',
				school: { id: 'other-school' },
				getRoles: () => [createMock<Role>({ name: RoleName.STUDENT })],
			});
			repo.findByIds.mockResolvedValue([foreign]);

			await expect(uc.sendForSchool(actorWith(Permission.STUDENT_LIST), [foreign.id])).rejects.toThrow(
				ForbiddenException
			);
			expect(accounts.findMultipleByUserId).not.toHaveBeenCalled();
			expect(mail.send).not.toHaveBeenCalled();
		});
	});
});
