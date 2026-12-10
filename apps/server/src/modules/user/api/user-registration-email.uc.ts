import { Configuration } from '@hpi-schul-cloud/commons';
import { AccountService } from '@modules/account';
import { ForbiddenException, Injectable } from '@nestjs/common';
import { Permission } from '@shared/domain/interface';

type LegacyId = string | { toString(): string };
type LegacyRole = LegacyId | { name: string };

export interface RegistrationEmailUser {
	_id: LegacyId;
	schoolId: LegacyId;
	email: string;
	firstName: string;
	lastName: string;
	roles: LegacyRole[];
	preferences?: { registrationMailSend?: boolean };
}

interface RegistrationEmailServices {
	users: {
		get(id: string): Promise<{ permissions?: Permission[] }>;
		patch(id: LegacyId, data: { preferences: { registrationMailSend: boolean } }): Promise<unknown>;
	};
	usersModel: {
		get(id: string): Promise<{ schoolId: LegacyId }>;
		find(params: {
			query: { _id: { $in: string[] }; $select: string[]; $populate: string };
			paginate: false;
		}): Promise<RegistrationEmailUser[]>;
	};
	roles: { get(id: LegacyId): Promise<{ name: string }> };
	registrationlink: {
		create(data: {
			role: { name: string };
			save: boolean;
			patchUser: boolean;
			schoolId: LegacyId;
			toHash: string;
		}): Promise<{ shortLink: string }>;
	};
	mails: {
		create(data: { email: string; subject: string; content: { text: string; html: string } }): Promise<unknown>;
	};
}

export interface RegistrationEmailFeathersApp {
	service<Path extends keyof RegistrationEmailServices>(path: Path): RegistrationEmailServices[Path];
}

@Injectable()
export class UserRegistrationEmailUc {
	constructor(private readonly accountService: AccountService) {}

	public async sendForSchool(
		app: RegistrationEmailFeathersApp,
		currentUserId: string,
		userIds: string[]
	): Promise<void> {
		const { permissions = [] } = await app.service('users').get(currentUserId);
		if (!permissions.includes(Permission.STUDENT_LIST) && !permissions.includes(Permission.TEACHER_LIST)) {
			throw new ForbiddenException('Sending registration emails requires STUDENT_LIST or TEACHER_LIST');
		}

		const currentUser = await app.service('usersModel').get(currentUserId);
		const users = await app.service('usersModel').find({
			query: {
				_id: { $in: userIds },
				$select: ['schoolId', 'email', 'firstName', 'lastName', 'preferences'],
				$populate: 'roles',
			},
			paginate: false,
		});
		if (
			users.length !== new Set(userIds.map((id) => id.toLowerCase())).size ||
			users.some((user) => String(user.schoolId) !== String(currentUser.schoolId))
		) {
			throw new ForbiddenException('Registration links can only be sent to users of your school');
		}

		await this.send(app, users);
	}

	public async send(app: RegistrationEmailFeathersApp, users: RegistrationEmailUser[]): Promise<void> {
		const accounts = await this.accountService.findMultipleByUserId(users.map((user) => String(user._id)));
		const registeredIds = new Set(accounts.map((account) => String(account.userId)));

		for (const user of users) {
			if (!registeredIds.has(String(user._id))) {
				// Send sequentially as in the Feathers service.

				await this.sendToUser(app, user);
			}
		}
	}

	private async sendToUser(app: RegistrationEmailFeathersApp, user: RegistrationEmailUser): Promise<void> {
		const userRole = user.roles[0];
		const role =
			typeof userRole === 'object' && 'name' in userRole ? userRole : await app.service('roles').get(userRole);
		const { shortLink } = await app.service('registrationlink').create({
			role,
			save: true,
			patchUser: true,
			schoolId: user.schoolId,
			toHash: user.email,
		});

		const title = String(Configuration.get('SC_TITLE'));
		await app.service('mails').create({
			email: user.email,
			subject: `Einladung für die Nutzung der ${title}!`,
			content: {
				text: `Einladung in die ${title}\nHallo ${user.firstName} ${user.lastName}!\n\nDu wurdest eingeladen, der ${title} beizutreten, bitte vervollständige deine Registrierung unter folgendem Link: \n${shortLink}\n\nViel Spaß und einen guten Start wünscht dir dein ${title}-Team`,
				html: '',
			},
		});

		if (!user.preferences?.registrationMailSend) {
			await app.service('users').patch(user._id, {
				preferences: { ...user.preferences, registrationMailSend: true },
			});
		}
	}
}
