import { createMock } from '@golevelup/ts-jest';
import { type AccountService } from '@modules/account';
import { ForbiddenException } from '@nestjs/common';
import { Permission } from '@shared/domain/interface';
import {
	type RegistrationEmailFeathersApp,
	type RegistrationEmailUser,
	UserRegistrationEmailUc,
} from './user-registration-email.uc';

describe(UserRegistrationEmailUc.name, () => {
	const currentUserId = '507f1f77bcf86cd799439011';
	const recipientId = '507f1f77bcf86cd799439012';
	const recipient: RegistrationEmailUser = {
		_id: recipientId,
		schoolId: 'school',
		email: 'recipient@example.org',
		firstName: 'First',
		lastName: 'Last',
		roles: [{ name: 'student' }],
	};

	const setup = () => {
		const accounts = createMock<AccountService>();
		accounts.findMultipleByUserId.mockResolvedValue([]);
		const services = {
			users: {
				get: jest.fn().mockResolvedValue({ permissions: [Permission.STUDENT_LIST] }),
				patch: jest.fn(),
			},
			usersModel: {
				get: jest.fn().mockResolvedValue({ schoolId: 'school' }),
				find: jest.fn().mockResolvedValue([recipient]),
			},
			roles: { get: jest.fn() },
			registrationlink: { create: jest.fn().mockResolvedValue({ shortLink: 'https://example.org/registration' }) },
			mails: { create: jest.fn() },
		};
		const app: RegistrationEmailFeathersApp = { service: (path) => services[path] };
		return { app, accounts, services, uc: new UserRegistrationEmailUc(accounts) };
	};

	it('sends the existing registration link and records delivery for a school user', async () => {
		const { app, services, uc } = setup();

		await uc.sendForSchool(app, currentUserId, [recipientId]);

		expect(services.registrationlink.create).toHaveBeenCalledWith(
			expect.objectContaining({ toHash: recipient.email, schoolId: recipient.schoolId })
		);
		expect(services.mails.create).toHaveBeenCalledWith(
			expect.objectContaining({
				email: recipient.email,
				content: expect.objectContaining({ text: expect.stringContaining('https://example.org/registration') }),
			})
		);
		expect(services.users.patch).toHaveBeenCalledWith(recipientId, { preferences: { registrationMailSend: true } });
	});

	it('rejects a request containing an out-of-school user before sending any mail', async () => {
		const { app, services, uc } = setup();
		services.usersModel.find.mockResolvedValue([{ ...recipient, schoolId: 'different school' }]);

		await expect(uc.sendForSchool(app, currentUserId, [recipientId])).rejects.toThrow(ForbiddenException);

		expect(services.registrationlink.create).not.toHaveBeenCalled();
		expect(services.mails.create).not.toHaveBeenCalled();
	});

	it('rejects a caller without either user-list permission', async () => {
		const { app, services, uc } = setup();
		services.users.get.mockResolvedValue({ permissions: [] });

		await expect(uc.sendForSchool(app, currentUserId, [recipientId])).rejects.toThrow(ForbiddenException);

		expect(services.usersModel.find).not.toHaveBeenCalled();
	});

	it('skips users who already have accounts', async () => {
		const { accounts, app, services, uc } = setup();
		type Account = Awaited<ReturnType<AccountService['findMultipleByUserId']>>[number];
		accounts.findMultipleByUserId.mockResolvedValue([createMock<Account>({ userId: recipientId })]);

		await uc.send(app, [recipient]);

		expect(services.registrationlink.create).not.toHaveBeenCalled();
		expect(services.mails.create).not.toHaveBeenCalled();
		expect(services.users.patch).not.toHaveBeenCalled();
	});
});
