import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { MikroORM } from '@mikro-orm/core';
import { Test, type TestingModule } from '@nestjs/testing';
import { setupEntities } from '@testing/database';
import { UserChangedSchoolEvent } from '../../user/domain/events/user-changed-school.event';
import { USER_PUBLIC_API_CONFIG_TOKEN, UserPublicApiConfig } from '../../user/user.config';
import { GroupEntity } from '../entity';
import { GroupRepo } from '../repo/group.repo';
import { UserChangedSchoolGroupHandlerService } from './user-changed-school-group-handler.service';

describe(UserChangedSchoolGroupHandlerService.name, () => {
	let module: TestingModule;
	let service: UserChangedSchoolGroupHandlerService;
	let groupRepo: DeepMocked<GroupRepo>;
	let userConfig: UserPublicApiConfig;

	beforeAll(async () => {
		module = await Test.createTestingModule({
			providers: [
				UserChangedSchoolGroupHandlerService,
				{
					provide: GroupRepo,
					useValue: createMock<GroupRepo>(),
				},
				{
					provide: MikroORM,
					useValue: await setupEntities([GroupEntity]),
				},
				{
					provide: USER_PUBLIC_API_CONFIG_TOKEN,
					useValue: new UserPublicApiConfig(),
				},
			],
		}).compile();

		service = module.get(UserChangedSchoolGroupHandlerService);
		groupRepo = module.get(GroupRepo);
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
			it('should remove user reference from all groups the user is part of', async () => {
				const { event } = setup(false);

				await service.handle(event);

				expect(groupRepo.removeUserReference).toHaveBeenCalledWith('user123');
				expect(groupRepo.removeUserReferenceExceptRoomGroups).not.toHaveBeenCalled();
			});
		});

		describe('when the school material transfer feature is enabled', () => {
			it('should remove user reference from all groups except room groups', async () => {
				const { event } = setup(true);

				await service.handle(event);

				expect(groupRepo.removeUserReferenceExceptRoomGroups).toHaveBeenCalledWith('user123');
				expect(groupRepo.removeUserReference).not.toHaveBeenCalled();
			});
		});
	});
});
