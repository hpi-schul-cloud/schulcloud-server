import { AccountService } from '@modules/account';
import { AuthorizationContextBuilder, AuthorizationService } from '@modules/authorization';
import { RoleName, RoleService } from '@modules/role';
import { SchoolService } from '@modules/school';
import {
	BadRequestException,
	ForbiddenException,
	Inject,
	Injectable,
	NotFoundException,
	UnauthorizedException,
} from '@nestjs/common';
import { RoleReference } from '@shared/domain/domainobject';
import { Permission } from '@shared/domain/interface';
import { isDisposableEmail } from 'disposable-email-domains-js';
import { UserService } from '../domain';
import { User, UserMikroOrmRepo } from '../repo';
import { CreateSchoolUserBodyParams } from './dto/create-school-user.body.params';
import { CreateSchoolUserResponse, SchoolUserInvitationOutcome } from './dto/create-school-user.response';
import {
	SCHOOL_USER_ADMINISTRATION_CONFIG_TOKEN,
	SchoolUserAdministrationConfig,
} from './school-user-administration.config';
import { UserRegistrationEmailUc } from './user-registration-email.uc';

@Injectable()
export class SchoolUserAdministrationUc {
	constructor(
		private readonly accountService: AccountService,
		private readonly roleService: RoleService,
		private readonly schoolService: SchoolService,
		private readonly authorizationService: AuthorizationService,
		private readonly userService: UserService,
		private readonly userRepo: UserMikroOrmRepo,
		private readonly registrationEmailUc: UserRegistrationEmailUc,
		@Inject(SCHOOL_USER_ADMINISTRATION_CONFIG_TOKEN) private readonly config: SchoolUserAdministrationConfig
	) {}

	public async create(accountId: string, params: CreateSchoolUserBodyParams): Promise<CreateSchoolUserResponse> {
		const actor = await this.findActor(accountId);
		const schoolId = actor.school.id;
		const school = await this.schoolService.getSchoolById(schoolId).catch((error: unknown) => {
			if (error instanceof NotFoundException) {
				throw new ForbiddenException('You do not have permission to create users with this role');
			}
			throw error;
		});
		const required = params.role === RoleName.STUDENT ? Permission.STUDENT_CREATE : Permission.TEACHER_CREATE;
		const context = AuthorizationContextBuilder.createSchoolUser(required);
		if (!this.authorizationService.hasPermission(actor, school, context)) {
			throw new ForbiddenException('You do not have permission to create users with this role');
		}
		if (school.hasExternalUserManagement()) {
			throw new ForbiddenException('Creating students or teachers is only possible in the source system');
		}
		if (params.role === RoleName.TEACHER && params.birthday !== undefined) {
			throw new BadRequestException('Birthday is only supported when creating a student');
		}

		const email = params.email.toLowerCase();
		if (this.config.blockDisposableEmail && isDisposableEmail(email)) {
			throw new BadRequestException('EMAIL_DOMAIN_BLOCKED');
		}
		if ((await this.userService.findByEmail(email)).length > 0) {
			throw new BadRequestException('Email already exists');
		}

		const role = await this.roleService.findByName(params.role);
		const user = await this.userService.save({
			firstName: params.firstName,
			lastName: params.lastName,
			email,
			birthday: params.birthday ? new Date(params.birthday) : undefined,
			roles: [new RoleReference(role)],
			schoolId,
			secondarySchools: [],
			forcePasswordChange: false,
		});
		if (!user.id) {
			throw new Error('Persisted school user is missing its id');
		}

		let invitation = SchoolUserInvitationOutcome.NOT_REQUESTED;
		if (params.sendRegistration) {
			try {
				const recipient = await this.userRepo.findById(user.id, true);
				const { queued } = await this.registrationEmailUc.send([recipient]);
				invitation = queued > 0 ? SchoolUserInvitationOutcome.SENT : SchoolUserInvitationOutcome.FAILED;
			} catch {
				invitation = SchoolUserInvitationOutcome.FAILED;
			}
		}

		return new CreateSchoolUserResponse(user.id, invitation);
	}

	public async findActor(accountId: string): Promise<User> {
		const account = await this.accountService.findById(accountId);
		if (!account.userId) {
			throw new UnauthorizedException('The account has no user');
		}
		return this.userRepo.findById(account.userId, true);
	}
}
