import { type Role } from '@modules/role/repo';
import { type School } from '@modules/school';
import { type User } from '@modules/user/repo';
import { type EntityId } from '@shared/domain/types';
import {
	MeAccountResponse,
	MeResponse,
	MeRoleResponse,
	MeSchoolLogoResponse,
	MeSchoolResponse,
	MePreferencesResponse,
	MeUserResponse,
} from '../dto';
import { type Permission } from '@shared/domain/interface';

export class MeResponseMapper {
	public static mapToResponse(
		school: School,
		user: User,
		accountId: EntityId,
		permissions: Permission[],
		systemId?: EntityId
	): MeResponse {
		const schoolResponse = MeResponseMapper.mapSchool(school);
		const userResponse = MeResponseMapper.mapUser(user);
		const rolesResponse = MeResponseMapper.mapUserRoles(user);
		const language = user.getInfo().language || school.getInfo().language;
		const accountResponse = MeResponseMapper.mapAccount(accountId);
		const userPreferences = user.getPreferences();

		const res = new MeResponse({
			school: schoolResponse,
			user: userResponse,
			roles: rolesResponse,
			permissions,
			language,
			account: accountResponse,
			systemId,
			preferences: new MePreferencesResponse({
				releaseDate: userPreferences.releaseDate as string | undefined,
			}),
		});

		return res;
	}

	private static mapSchool(school: School): MeSchoolResponse {
		const schoolInfoProps = school.getInfo();
		const { dataUrl: url, name } = schoolInfoProps.logo || {};

		const logo = new MeSchoolLogoResponse({
			url,
			name,
		});

		const schoolResponse = new MeSchoolResponse({
			id: schoolInfoProps.id,
			name: schoolInfoProps.name,
			logo,
		});

		return schoolResponse;
	}

	private static mapUser(user: User): MeUserResponse {
		const userInfo = user.getInfo();

		const userResponse = new MeUserResponse({
			id: userInfo.id,
			firstName: userInfo.firstName,
			lastName: userInfo.lastName,
			email: user.email,
			discoverable: user.discoverable ?? false,
			customAvatarBackgroundColor: userInfo.customAvatarBackgroundColor,
		});

		return userResponse;
	}

	private static mapUserRoles(user: User): MeRoleResponse[] {
		const roles = user.getRoles();
		const rolesResponse = roles.map((role) => MeResponseMapper.mapRole(role));

		return rolesResponse;
	}

	private static mapRole(role: Role): MeRoleResponse {
		const roleResponse = new MeRoleResponse({
			id: role.id,
			name: role.name,
		});

		return roleResponse;
	}

	private static mapAccount(accountId: EntityId): MeAccountResponse {
		const accountResponse = new MeAccountResponse({
			id: accountId,
		});

		return accountResponse;
	}
}
