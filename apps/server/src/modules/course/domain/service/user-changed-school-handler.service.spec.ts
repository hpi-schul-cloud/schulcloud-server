import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { MikroORM } from '@mikro-orm/core';
import { Test, type TestingModule } from '@nestjs/testing';
import { setupEntities } from '@testing/database';
import { UserChangedSchoolEvent } from '../../../user/domain/events/user-changed-school.event';
import { USER_PUBLIC_API_CONFIG_TOKEN, UserPublicApiConfig } from '../../../user/user.config';
import { CourseEntity } from '../../repo';
import { CourseRepo } from '../../repo/course.repo';
import { UserChangedSchoolHandlerService } from './user-changed-school-handler.service';

describe(UserChangedSchoolHandlerService.name, () => {
	let module: TestingModule;
	let service: UserChangedSchoolHandlerService;
	let courseRepo: DeepMocked<CourseRepo>;
	let userConfig: UserPublicApiConfig;

	beforeAll(async () => {
		module = await Test.createTestingModule({
			providers: [
				UserChangedSchoolHandlerService,
				{
					provide: CourseRepo,
					useValue: createMock<CourseRepo>(),
				},
				{
					provide: MikroORM,
					useValue: await setupEntities([CourseEntity]),
				},
				{
					provide: USER_PUBLIC_API_CONFIG_TOKEN,
					useValue: new UserPublicApiConfig(),
				},
			],
		}).compile();

		service = module.get(UserChangedSchoolHandlerService);
		courseRepo = module.get(CourseRepo);
		userConfig = module.get(USER_PUBLIC_API_CONFIG_TOKEN);
	});

	afterAll(async () => {
		await module.close();
	});

	afterEach(() => {
		jest.resetAllMocks();
	});

	describe('handle', () => {
		const setup = (featureSchoolMaterialTransferEnabled: boolean) => {
			userConfig.featureSchoolMaterialTransferEnabled = featureSchoolMaterialTransferEnabled;
			const event = new UserChangedSchoolEvent('user123', 'school456');

			return { event };
		};

		describe('when the school material transfer feature is disabled', () => {
			it('should remove the user from the courses of the old school', async () => {
				const { event } = setup(false);

				await service.handle(event);

				expect(courseRepo.removeUserFromCourses).toHaveBeenCalledWith('user123', 'school456');
				expect(courseRepo.moveTeacherToFormerTeachers).not.toHaveBeenCalled();
			});
		});

		describe('when the school material transfer feature is enabled', () => {
			it('should remember the user as former teacher of the courses of the old school', async () => {
				const { event } = setup(true);

				await service.handle(event);

				expect(courseRepo.moveTeacherToFormerTeachers).toHaveBeenCalledWith('user123', 'school456');
			});

			it('should still remove the user from the courses of the old school', async () => {
				const { event } = setup(true);

				await service.handle(event);

				expect(courseRepo.removeUserFromCourses).toHaveBeenCalledWith('user123', 'school456');
			});
		});
	});
});
