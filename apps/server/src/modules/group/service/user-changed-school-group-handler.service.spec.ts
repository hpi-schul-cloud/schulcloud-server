import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { MikroORM } from '@mikro-orm/core';
import { RoleService } from '@modules/role';
import { roleDtoFactory } from '@modules/role/testing';
import { Test, type TestingModule } from '@nestjs/testing';
import { Permission } from '@shared/domain/interface';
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
	let roleService: DeepMocked<RoleService>;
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
					provide: RoleService,
					useValue: createMock<RoleService>(),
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
		roleService = module.get(RoleService);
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
				expect(groupRepo.moveUserToFormerUsersOfRoomGroups).not.toHaveBeenCalled();
			});
		});

		describe('when the school material transfer feature is enabled', () => {
			const setupRoles = () => {
				const ownerRole = roleDtoFactory.build({ permissions: [Permission.ROOM_COPY_ROOM] });
				const viewerRole = roleDtoFactory.build({ permissions: [Permission.ROOM_LIST_CONTENT] });
				const roleWithoutPermissions = roleDtoFactory.build({ permissions: undefined });
				roleService.findAll.mockResolvedValueOnce([ownerRole, viewerRole, roleWithoutPermissions]);

				return { ownerRole };
			};

			it('should remember the user as former user of the room groups they were allowed to copy', async () => {
				const { event } = setup(true);
				const { ownerRole } = setupRoles();

				await service.handle(event);

				expect(groupRepo.moveUserToFormerUsersOfRoomGroups).toHaveBeenCalledWith('user123', 'school456', [
					ownerRole.id,
				]);
			});

			it('should still remove user reference from all groups the user is part of', async () => {
				const { event } = setup(true);
				setupRoles();

				await service.handle(event);

				expect(groupRepo.removeUserReference).toHaveBeenCalledWith('user123');
			});
		});
	});
});
