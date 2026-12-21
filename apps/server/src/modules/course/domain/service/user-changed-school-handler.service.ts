import { MikroORM, EnsureRequestContext } from '@mikro-orm/core';
import { Inject, Injectable } from '@nestjs/common';
import { EventsHandler, IEventHandler } from '@nestjs/cqrs';
import { UserChangedSchoolEvent } from '../../../user/domain/events/user-changed-school.event';
import { USER_PUBLIC_API_CONFIG_TOKEN, UserPublicApiConfig } from '../../../user/user.config';
import { CourseRepo } from '../../repo/course.repo';

@Injectable()
@EventsHandler(UserChangedSchoolEvent)
export class UserChangedSchoolHandlerService implements IEventHandler<UserChangedSchoolEvent> {
	constructor(
		private readonly courseRepo: CourseRepo,
		private readonly orm: MikroORM,
		@Inject(USER_PUBLIC_API_CONFIG_TOKEN) private readonly userConfig: UserPublicApiConfig
	) {}

	@EnsureRequestContext()
	public async handle(event: UserChangedSchoolEvent): Promise<void> {
		if (this.userConfig.featureSchoolMaterialTransferEnabled) {
			// The teacher is kept in the courses so they show up as former memberships and can be transferred.
			// Access isolation is enforced by checking user.school.id against course.school.
			return;
		}

		await this.courseRepo.removeUserFromCourses(event.userId, event.oldSchoolId);
	}
}
