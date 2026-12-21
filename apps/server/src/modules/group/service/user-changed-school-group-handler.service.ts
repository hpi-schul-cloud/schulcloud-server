import { MikroORM, EnsureRequestContext } from '@mikro-orm/core';
import { Inject, Injectable } from '@nestjs/common';
import { EventsHandler, IEventHandler } from '@nestjs/cqrs';
import { UserChangedSchoolEvent } from '../../user/domain/events/user-changed-school.event';
import { USER_PUBLIC_API_CONFIG_TOKEN, UserPublicApiConfig } from '../../user/user.config';
import { GroupRepo } from '../repo/group.repo';

@Injectable()
@EventsHandler(UserChangedSchoolEvent)
export class UserChangedSchoolGroupHandlerService implements IEventHandler<UserChangedSchoolEvent> {
	constructor(
		private readonly groupRepo: GroupRepo,
		private readonly orm: MikroORM,
		@Inject(USER_PUBLIC_API_CONFIG_TOKEN) private readonly userConfig: UserPublicApiConfig
	) {}

	@EnsureRequestContext()
	public async handle(event: UserChangedSchoolEvent): Promise<void> {
		if (this.userConfig.featureSchoolMaterialTransferEnabled) {
			// Room groups are kept so the rooms show up as former memberships and can be transferred.
			// Access isolation is enforced by RoomRule.hasAccessToSchool checking user.school.id.
			await this.groupRepo.removeUserReferenceExceptRoomGroups(event.userId);
			return;
		}

		await this.groupRepo.removeUserReference(event.userId);
	}
}
