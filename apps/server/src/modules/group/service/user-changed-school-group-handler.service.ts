import { MikroORM, EnsureRequestContext } from '@mikro-orm/core';
import { Inject, Injectable } from '@nestjs/common';
import { EventsHandler, IEventHandler } from '@nestjs/cqrs';
import { RoleService } from '@modules/role';
import { Permission } from '@shared/domain/interface';
import { UserChangedSchoolEvent } from '../../user/domain/events/user-changed-school.event';
import { USER_PUBLIC_API_CONFIG_TOKEN, UserPublicApiConfig } from '../../user/user.config';
import { GroupRepo } from '../repo/group.repo';

@Injectable()
@EventsHandler(UserChangedSchoolEvent)
export class UserChangedSchoolGroupHandlerService implements IEventHandler<UserChangedSchoolEvent> {
	constructor(
		private readonly groupRepo: GroupRepo,
		private readonly roleService: RoleService,
		private readonly orm: MikroORM,
		@Inject(USER_PUBLIC_API_CONFIG_TOKEN) private readonly userConfig: UserPublicApiConfig
	) {}

	@EnsureRequestContext()
	public async handle(event: UserChangedSchoolEvent): Promise<void> {
		if (this.userConfig.featureSchoolMaterialTransferEnabled) {
			// The user loses the room membership like before, but is remembered as former user of the rooms
			// they were allowed to copy, so these rooms can be listed and copied into the new school.
			const roles = await this.roleService.findAll();
			const roleIds = roles
				.filter((role) => role.permissions?.includes(Permission.ROOM_COPY_ROOM))
				.map((role) => role.id);
			await this.groupRepo.moveUserToFormerUsersOfRoomGroups(event.userId, event.oldSchoolId, roleIds);
		}

		await this.groupRepo.removeUserReference(event.userId);
	}
}
