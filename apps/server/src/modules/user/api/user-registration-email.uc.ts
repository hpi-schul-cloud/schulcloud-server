import { MailService, NoDeliverableRecipientsException } from '@infra/mail';
import { AccountService } from '@modules/account';
import { RoleName } from '@modules/role';
import { BadRequestException, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { Permission } from '@shared/domain/interface';
import { randomBytes } from 'node:crypto';
import { User, UserMikroOrmRepo } from '../repo';
import { RegistrationEmailsResponse } from './dto/registration-emails.response';
import {
	SCHOOL_USER_ADMINISTRATION_CONFIG_TOKEN,
	SchoolUserAdministrationConfig,
} from './school-user-administration.config';

@Injectable()
export class UserRegistrationEmailUc {
	constructor(
		private readonly accountService: AccountService,
		private readonly userRepo: UserMikroOrmRepo,
		private readonly mailService: MailService,
		@Inject(SCHOOL_USER_ADMINISTRATION_CONFIG_TOKEN) private readonly config: SchoolUserAdministrationConfig
	) {}

	public async sendForSchool(actor: User, userIds: string[]): Promise<RegistrationEmailsResponse> {
		const permissions = new Set(actor.getRoles().flatMap((role) => role.resolvePermissions()));
		if (!permissions.has(Permission.STUDENT_LIST) && !permissions.has(Permission.TEACHER_LIST)) {
			throw new ForbiddenException('You do not have permission to send registration emails');
		}

		const ids = [...new Set(userIds.map((id) => id.toLowerCase()))];
		if (ids.length === 0) {
			return new RegistrationEmailsResponse();
		}

		const users = await this.userRepo.findByIds(ids, true);
		if (users.length !== ids.length || users.some((user) => user.school.id !== actor.school.id)) {
			throw new ForbiddenException('You do not have permission to invite all selected users');
		}

		const unregistered = await this.findUnregisteredUsers(users);
		const recipients = unregistered.map((user) => {
			const role = user
				.getRoles()
				.find(
					({ name }) =>
						(name === RoleName.STUDENT && permissions.has(Permission.STUDENT_LIST)) ||
						(name === RoleName.TEACHER && permissions.has(Permission.TEACHER_LIST))
				);
			if (!role) {
				throw new ForbiddenException('You do not have permission to invite all selected users');
			}
			return { user, role: role.name };
		});

		return this.sendToRecipients(recipients);
	}

	public async send(users: User[]): Promise<RegistrationEmailsResponse> {
		const unregistered = await this.findUnregisteredUsers(users);
		return this.sendToRecipients(
			unregistered.map((user) => {
				return { user, role: user.getRoles()[0]?.name };
			})
		);
	}

	private async findUnregisteredUsers(users: User[]): Promise<User[]> {
		if (users.length === 0) {
			return [];
		}

		const accounts = await this.accountService.findMultipleByUserId(users.map((user) => user.id));
		const registeredIds = new Set(accounts.map((account) => account.userId));
		return users.filter((user) => !registeredIds.has(user.id));
	}

	private async sendToRecipients(recipients: { user: User; role?: RoleName }[]): Promise<RegistrationEmailsResponse> {
		const result = new RegistrationEmailsResponse();
		for (const { user, role } of recipients) {
			try {
				await this.sendToUser(user, role);
				result.queued += 1;
			} catch (error) {
				if (!(error instanceof NoDeliverableRecipientsException)) {
					throw error;
				}
				result.blocked += 1;
			}
		}
		return result;
	}

	private async sendToUser(user: User, role?: RoleName): Promise<void> {
		if (!role || !user.email) {
			throw new BadRequestException('The user needs a role and an email address to receive a registration email');
		}

		const importHash = await this.userRepo.getOrSetRegistrationHash(user, randomBytes(32).toString('base64url'));
		if (!importHash) {
			throw new BadRequestException('The registration recipient changed. Reload the user and retry.');
		}

		const suffix = role === RoleName.STUDENT ? '' : '/byemployee';
		const host = this.config.host.endsWith('/') ? this.config.host.slice(0, -1) : this.config.host;
		const url = new URL(`${host}/registration/${user.school.id}${suffix}`);
		url.searchParams.set('importHash', importHash);
		const { title } = this.config;
		await this.mailService.send(
			{
				recipients: [user.email],
				from: this.config.sender,
				mail: {
					subject: `Einladung für die Nutzung der ${title}!`,
					plainTextContent: [
						`Einladung in die ${title}`,
						`Hallo ${user.firstName} ${user.lastName}!`,
						'',
						`Du wurdest eingeladen, der ${title} beizutreten, bitte vervollständige deine Registrierung unter folgendem Link: `,
						url.toString(),
						'',
						`Viel Spaß und einen guten Start wünscht dir dein ${title}-Team`,
					].join('\n'),
				},
			},
			{ logContent: false, requireDelivery: true }
		);

		if (!user.preferences?.registrationMailSend) {
			await this.userRepo.markRegistrationMailSent(user.id);
		}
	}
}
