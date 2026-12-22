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
			// The teacher loses access like every other user, but is remembered as former teacher,
			// so the course can be listed and copied into the new school.
			await this.courseRepo.moveTeacherToFormerTeachers(event.userId, event.oldSchoolId);
		}

		await this.courseRepo.removeUserFromCourses(event.userId, event.oldSchoolId);
	}
}
