/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return */
import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { AuthorizationService } from '@modules/authorization';
import { CopyStatusEnum } from '@modules/copy-helper';
import { CourseService } from '@modules/course';
import { CourseEntity } from '@modules/course/repo';
import { CourseCopyService } from '@modules/learnroom';
import { RoomService } from '@modules/room';
import { RoomMembershipService } from '@modules/room-membership';
import { SagaService } from '@modules/saga';
import { USER_PUBLIC_API_CONFIG_TOKEN, UserPublicApiConfig, UserService } from '@modules/user';
import { userDoFactory } from '@modules/user/testing';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { FeatureDisabledLoggableException } from '@shared/common/loggable-exception';
import { Permission } from '@shared/domain/interface';
import { Test, type TestingModule } from '@nestjs/testing';
import { EntityManager, ObjectId } from '@mikro-orm/mongodb';
import { FormerMembershipUc } from './former-membership.uc';
import { SchoolMaterialTransferRequestRepo } from '../repo';

describe('FormerMembershipUc', () => {
	let module: TestingModule;
	let uc: FormerMembershipUc;
	let em: DeepMocked<EntityManager>;
	let userService: DeepMocked<UserService>;
	let courseService: DeepMocked<CourseService>;
	let roomService: DeepMocked<RoomService>;
	let roomMembershipService: DeepMocked<RoomMembershipService>;
	let courseCopyService: DeepMocked<CourseCopyService>;
	let sagaService: DeepMocked<SagaService>;
	let transferRequestRepo: DeepMocked<SchoolMaterialTransferRequestRepo>;
	let authorizationService: DeepMocked<AuthorizationService>;
	let userConfig: UserPublicApiConfig;

	beforeAll(async () => {
		module = await Test.createTestingModule({
			providers: [
				FormerMembershipUc,
				{ provide: EntityManager, useValue: createMock<EntityManager>() },
				{ provide: UserService, useValue: createMock<UserService>() },
				{ provide: CourseService, useValue: createMock<CourseService>() },
				{ provide: RoomService, useValue: createMock<RoomService>() },
				{ provide: RoomMembershipService, useValue: createMock<RoomMembershipService>() },
				{ provide: CourseCopyService, useValue: createMock<CourseCopyService>() },
				{ provide: SagaService, useValue: createMock<SagaService>() },
				{ provide: SchoolMaterialTransferRequestRepo, useValue: createMock<SchoolMaterialTransferRequestRepo>() },
				{ provide: AuthorizationService, useValue: createMock<AuthorizationService>() },
				{ provide: USER_PUBLIC_API_CONFIG_TOKEN, useValue: new UserPublicApiConfig() },
			],
		}).compile();

		uc = module.get(FormerMembershipUc);
		em = module.get(EntityManager);
		userService = module.get(UserService);
		courseService = module.get(CourseService);
		roomService = module.get(RoomService);
		roomMembershipService = module.get(RoomMembershipService);
		courseCopyService = module.get(CourseCopyService);
		sagaService = module.get(SagaService);
		transferRequestRepo = module.get(SchoolMaterialTransferRequestRepo);
		authorizationService = module.get(AuthorizationService);
		userConfig = module.get(USER_PUBLIC_API_CONFIG_TOKEN);
	});

	beforeEach(() => {
		userConfig.featureSchoolMaterialTransferEnabled = true;
	});

	afterAll(async () => {
		await module.close();
	});

	afterEach(() => {
		jest.resetAllMocks();
	});

	const userId = new ObjectId().toHexString();
	const currentSchoolId = new ObjectId().toHexString();
	const oldSchoolId = new ObjectId().toHexString();
	const secondarySchoolId = new ObjectId().toHexString();

	const setupUser = (schoolId: string | undefined = currentSchoolId, permissionsGranted = true) => {
		const user = {
			id: userId,
			school: schoolId ? { id: schoolId } : undefined,
			secondarySchools: [{ school: { id: secondarySchoolId } }],
		} as any;
		authorizationService.getUserWithPermissions.mockResolvedValueOnce(user);
		authorizationService.hasAllPermissions.mockReturnValue(permissionsGranted);

		return user;
	};

	const buildCourse = (props: { schoolId?: string; teacherIds?: string[] } = {}) => {
		const course = {
			id: new ObjectId().toHexString(),
			name: 'Biologie 9',
			school: { id: props.schoolId ?? oldSchoolId },
			getTeacherIds: () => props.teacherIds ?? [userId],
		} as any;

		return course;
	};

	const buildRoomAuthorizable = (roomPermissions: Permission[] | null) => {
		const members =
			roomPermissions === null
				? []
				: [{ userId, userSchoolId: currentSchoolId, roles: [{ permissions: roomPermissions }] }];

		return { members } as any;
	};

	describe('list', () => {
		it('returns empty array if user has no schoolId', async () => {
			const user = userDoFactory.build({ id: userId, schoolId: undefined });
			userService.findById.mockResolvedValueOnce(user);

			const result = await uc.list(userId);
			expect(result).toEqual([]);
		});

		it('finds former courses and rooms dynamically', async () => {
			const user = userDoFactory.build({ id: userId, schoolId: currentSchoolId });
			userService.findById.mockResolvedValueOnce(user);

			const course = {
				id: new ObjectId().toHexString(),
				name: 'Mathe 10',
				school: { id: oldSchoolId, name: 'Alte Schule' },
			} as any;
			em.find.mockResolvedValueOnce([course]); // courses

			const groupId = new ObjectId().toHexString();
			const roomId = new ObjectId().toHexString();
			const group = {
				id: groupId,
				organization: { id: oldSchoolId, name: 'Alte Schule' },
			} as any;
			em.find.mockResolvedValueOnce([group]); // room groups

			roomMembershipService.getRoomIdByUserGroupId.mockResolvedValueOnce(roomId);
			roomService.getSingleRoom.mockResolvedValueOnce({
				id: roomId,
				name: 'Fachschaft Mathe',
				schoolId: oldSchoolId,
			} as any);

			const items = await uc.list(userId);

			expect(items).toHaveLength(2);
			expect(items[0]).toMatchObject({
				type: 'course',
				refId: course.id,
				name: 'Mathe 10',
				schoolId: oldSchoolId,
				schoolName: 'Alte Schule',
			});
			expect(items[1]).toMatchObject({
				type: 'room',
				refId: roomId,
				name: 'Fachschaft Mathe',
				schoolId: oldSchoolId,
				schoolName: 'Alte Schule',
			});
		});

		it('ignores rooms that fail to load', async () => {
			const user = userDoFactory.build({ id: userId, schoolId: currentSchoolId });
			userService.findById.mockResolvedValueOnce(user);

			em.find.mockResolvedValueOnce([]); // courses
			const groupId = new ObjectId().toHexString();
			em.find.mockResolvedValueOnce([{ id: groupId }] as any); // room groups

			roomMembershipService.getRoomIdByUserGroupId.mockResolvedValueOnce('deleted-room-id');
			roomService.getSingleRoom.mockRejectedValueOnce(new NotFoundException());

			const items = await uc.list(userId);
			expect(items).toEqual([]);
		});
	});

	describe('transfer', () => {
		it('throws BadRequestException if user has no schoolId', async () => {
			setupUser(null as any);

			await expect(uc.transfer(userId, 'course', 'course-123')).rejects.toThrow(BadRequestException);
		});

		describe('when transferring a course', () => {
			it('copies the course, unlinks the teacher, and records an audit entry', async () => {
				setupUser();
				const course = buildCourse();
				const newCourseId = new ObjectId().toHexString();
				courseService.findById.mockResolvedValueOnce(course);
				courseCopyService.copyCourse.mockResolvedValueOnce({
					status: CopyStatusEnum.SUCCESS,
					copyEntity: { id: newCourseId } as any,
				} as any);
				em.nativeUpdate.mockResolvedValueOnce(1 as any);
				transferRequestRepo.create.mockResolvedValueOnce({} as any);

				const result = await uc.transfer(userId, 'course', course.id);

				expect(result).toMatchObject({ success: true, type: 'course', refId: course.id, newRefId: newCourseId });
				expect(authorizationService.hasAllPermissions).toHaveBeenCalledWith(expect.anything(), [
					Permission.COURSE_CREATE,
				]);
				expect(em.nativeUpdate).toHaveBeenCalledWith(
					CourseEntity,
					{ _id: new ObjectId(course.id) },
					{ $pull: { teacherIds: new ObjectId(userId) } }
				);
				expect(transferRequestRepo.create).toHaveBeenCalledWith(
					expect.objectContaining({
						requesterUserId: userId,
						requesterSchoolId: currentSchoolId,
						originSchoolId: oldSchoolId,
						type: 'course',
						refId: course.id,
						targetRefId: newCourseId,
						status: 'completed',
					})
				);
			});

			it('throws ForbiddenException if the user is not a teacher of the course', async () => {
				setupUser();
				courseService.findById.mockResolvedValueOnce(buildCourse({ teacherIds: [new ObjectId().toHexString()] }));

				await expect(uc.transfer(userId, 'course', 'course-123')).rejects.toThrow(ForbiddenException);
				expect(courseCopyService.copyCourse).not.toHaveBeenCalled();
			});

			it('throws ForbiddenException if the course belongs to the current school', async () => {
				setupUser();
				courseService.findById.mockResolvedValueOnce(buildCourse({ schoolId: currentSchoolId }));

				await expect(uc.transfer(userId, 'course', 'course-123')).rejects.toThrow(ForbiddenException);
				expect(courseCopyService.copyCourse).not.toHaveBeenCalled();
			});

			it('throws ForbiddenException if the course belongs to a secondary school of the user', async () => {
				setupUser();
				courseService.findById.mockResolvedValueOnce(buildCourse({ schoolId: secondarySchoolId }));

				await expect(uc.transfer(userId, 'course', 'course-123')).rejects.toThrow(ForbiddenException);
				expect(courseCopyService.copyCourse).not.toHaveBeenCalled();
			});

			it('throws ForbiddenException if the user is not allowed to create courses', async () => {
				setupUser(currentSchoolId, false);
				courseService.findById.mockResolvedValueOnce(buildCourse());

				await expect(uc.transfer(userId, 'course', 'course-123')).rejects.toThrow(ForbiddenException);
				expect(courseCopyService.copyCourse).not.toHaveBeenCalled();
			});

			it('throws BadRequestException if the course copy fails', async () => {
				setupUser();
				courseService.findById.mockResolvedValueOnce(buildCourse());
				courseCopyService.copyCourse.mockResolvedValueOnce({ status: CopyStatusEnum.FAIL } as any);

				await expect(uc.transfer(userId, 'course', 'course-123')).rejects.toThrow(BadRequestException);
			});
		});

		describe('when transferring a room', () => {
			const setupRoom = (roomPermissions: Permission[] | null, schoolId = oldSchoolId) => {
				const roomId = new ObjectId().toHexString();
				roomService.getSingleRoom.mockResolvedValueOnce({ id: roomId, name: 'Lehrerzimmer', schoolId } as any);
				roomMembershipService.getRoomAuthorizable.mockResolvedValueOnce(buildRoomAuthorizable(roomPermissions));

				return roomId;
			};

			it('copies the room via saga, unlinks the member, and records an audit entry', async () => {
				setupUser();
				const roomId = setupRoom([Permission.ROOM_COPY_ROOM]);
				const newRoomId = new ObjectId().toHexString();
				sagaService.executeSaga.mockResolvedValueOnce({
					roomCopied: { id: newRoomId, name: 'Lehrerzimmer (Kopie)' },
					boardsCopied: [],
				});
				roomMembershipService.removeMembersFromRoom.mockResolvedValueOnce();
				transferRequestRepo.create.mockResolvedValueOnce({} as any);

				const result = await uc.transfer(userId, 'room', roomId);

				expect(result).toMatchObject({ success: true, type: 'room', refId: roomId, newRefId: newRoomId });
				expect(authorizationService.hasAllPermissions).toHaveBeenCalledWith(expect.anything(), [
					Permission.SCHOOL_CREATE_ROOM,
				]);
				expect(roomMembershipService.removeMembersFromRoom).toHaveBeenCalledWith(roomId, [userId]);
				expect(transferRequestRepo.create).toHaveBeenCalledWith(
					expect.objectContaining({
						requesterUserId: userId,
						requesterSchoolId: currentSchoolId,
						originSchoolId: oldSchoolId,
						type: 'room',
						refId: roomId,
						targetRefId: newRoomId,
						status: 'completed',
					})
				);
			});

			it('throws ForbiddenException if the user is not a member of the room', async () => {
				setupUser();
				const roomId = setupRoom(null);

				await expect(uc.transfer(userId, 'room', roomId)).rejects.toThrow(ForbiddenException);
				expect(sagaService.executeSaga).not.toHaveBeenCalled();
			});

			it('throws ForbiddenException if the member is not allowed to copy the room', async () => {
				setupUser();
				const roomId = setupRoom([Permission.ROOM_LIST_CONTENT]);

				await expect(uc.transfer(userId, 'room', roomId)).rejects.toThrow(ForbiddenException);
				expect(sagaService.executeSaga).not.toHaveBeenCalled();
			});

			it('throws ForbiddenException if the room belongs to the current school', async () => {
				setupUser();
				const roomId = setupRoom([Permission.ROOM_COPY_ROOM], currentSchoolId);

				await expect(uc.transfer(userId, 'room', roomId)).rejects.toThrow(ForbiddenException);
				expect(sagaService.executeSaga).not.toHaveBeenCalled();
			});

			it('throws ForbiddenException if the user is not allowed to create rooms', async () => {
				setupUser(currentSchoolId, false);
				const roomId = setupRoom([Permission.ROOM_COPY_ROOM]);

				await expect(uc.transfer(userId, 'room', roomId)).rejects.toThrow(ForbiddenException);
				expect(sagaService.executeSaga).not.toHaveBeenCalled();
			});
		});
	});

	describe('transferAll', () => {
		it('transfers all items and aggregates results', async () => {
			const userDo = userDoFactory.build({ id: userId, schoolId: currentSchoolId });
			userService.findById.mockResolvedValueOnce(userDo);
			setupUser();

			const course = buildCourse();
			em.find.mockResolvedValueOnce([course]); // courses
			em.find.mockResolvedValueOnce([]); // rooms

			courseService.findById.mockResolvedValueOnce(course);
			courseCopyService.copyCourse.mockResolvedValueOnce({
				status: CopyStatusEnum.SUCCESS,
				copyEntity: { id: 'new-c-id' } as any,
			} as any);
			em.nativeUpdate.mockResolvedValueOnce(1 as any);
			transferRequestRepo.create.mockResolvedValueOnce({} as any);

			const response = await uc.transferAll(userId);

			expect(response.total).toBe(1);
			expect(response.transferred).toBe(1);
			expect(response.failed).toBe(0);
			expect(response.results).toHaveLength(1);
			expect(response.results[0].success).toBe(true);
		});
	});

	describe('discard', () => {
		it('unlinks course teacher and records audit entry with status discarded', async () => {
			setupUser();
			const course = buildCourse();
			courseService.findById.mockResolvedValueOnce(course);
			em.nativeUpdate.mockResolvedValueOnce(1 as any);
			transferRequestRepo.create.mockResolvedValueOnce({} as any);

			await uc.discard(userId, 'course', course.id);

			expect(em.nativeUpdate).toHaveBeenCalledWith(
				CourseEntity,
				{ _id: new ObjectId(course.id) },
				{ $pull: { teacherIds: new ObjectId(userId) } }
			);
			expect(transferRequestRepo.create).toHaveBeenCalledWith(
				expect.objectContaining({
					requesterUserId: userId,
					originSchoolId: oldSchoolId,
					type: 'course',
					refId: course.id,
					status: 'discarded',
				})
			);
		});

		it('throws NotFoundException if the course does not exist', async () => {
			setupUser();
			courseService.findById.mockRejectedValueOnce(new NotFoundException());

			await expect(uc.discard(userId, 'course', 'course-123')).rejects.toThrow(NotFoundException);
			expect(transferRequestRepo.create).not.toHaveBeenCalled();
		});

		it('throws ForbiddenException if the course is not a former course of the user', async () => {
			setupUser();
			courseService.findById.mockResolvedValueOnce(buildCourse({ schoolId: currentSchoolId }));

			await expect(uc.discard(userId, 'course', 'course-123')).rejects.toThrow(ForbiddenException);
			expect(em.nativeUpdate).not.toHaveBeenCalled();
			expect(transferRequestRepo.create).not.toHaveBeenCalled();
		});

		it('unlinks room member and records audit entry with status discarded', async () => {
			setupUser();
			const roomId = new ObjectId().toHexString();
			roomService.getSingleRoom.mockResolvedValueOnce({
				id: roomId,
				name: 'Klassenraum',
				schoolId: oldSchoolId,
			} as any);
			roomMembershipService.getRoomAuthorizable.mockResolvedValueOnce(
				buildRoomAuthorizable([Permission.ROOM_LIST_CONTENT])
			);
			roomMembershipService.removeMembersFromRoom.mockResolvedValueOnce();
			transferRequestRepo.create.mockResolvedValueOnce({} as any);

			await uc.discard(userId, 'room', roomId);

			expect(roomMembershipService.removeMembersFromRoom).toHaveBeenCalledWith(roomId, [userId]);
			expect(transferRequestRepo.create).toHaveBeenCalledWith(
				expect.objectContaining({
					requesterUserId: userId,
					originSchoolId: oldSchoolId,
					type: 'room',
					refId: roomId,
					status: 'discarded',
				})
			);
		});

		it('throws ForbiddenException if the user is not a member of the room', async () => {
			setupUser();
			const roomId = new ObjectId().toHexString();
			roomService.getSingleRoom.mockResolvedValueOnce({
				id: roomId,
				name: 'Klassenraum',
				schoolId: oldSchoolId,
			} as any);
			roomMembershipService.getRoomAuthorizable.mockResolvedValueOnce(buildRoomAuthorizable(null));

			await expect(uc.discard(userId, 'room', roomId)).rejects.toThrow(ForbiddenException);
			expect(roomMembershipService.removeMembersFromRoom).not.toHaveBeenCalled();
			expect(transferRequestRepo.create).not.toHaveBeenCalled();
		});
	});

	describe('when the school material transfer feature is disabled', () => {
		beforeEach(() => {
			userConfig.featureSchoolMaterialTransferEnabled = false;
		});

		it('list should throw FeatureDisabledLoggableException', async () => {
			await expect(uc.list(userId)).rejects.toThrow(FeatureDisabledLoggableException);
		});

		it('transfer should throw FeatureDisabledLoggableException', async () => {
			await expect(uc.transfer(userId, 'course', new ObjectId().toHexString())).rejects.toThrow(
				FeatureDisabledLoggableException
			);
		});

		it('transferAll should throw FeatureDisabledLoggableException', async () => {
			await expect(uc.transferAll(userId)).rejects.toThrow(FeatureDisabledLoggableException);
		});

		it('discard should throw FeatureDisabledLoggableException', async () => {
			await expect(uc.discard(userId, 'room', new ObjectId().toHexString())).rejects.toThrow(
				FeatureDisabledLoggableException
			);
		});
	});
});
