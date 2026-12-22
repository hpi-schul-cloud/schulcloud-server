/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return */
import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { ObjectId } from '@mikro-orm/mongodb';
import { FileCopyRetryContext } from '@infra/files-storage-amqp-client';
import { AuthorizationService } from '@modules/authorization';
import { CopyStatusEnum } from '@modules/copy-helper';
import { CourseService } from '@modules/course';
import { GroupService } from '@modules/group';
import { CourseCopyService } from '@modules/learnroom';
import { RoomService } from '@modules/room';
import { RoomMembershipService } from '@modules/room-membership';
import { SagaService } from '@modules/saga';
import { USER_PUBLIC_API_CONFIG_TOKEN, UserPublicApiConfig } from '@modules/user';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { FeatureDisabledLoggableException } from '@shared/common/loggable-exception';
import { Permission } from '@shared/domain/interface';
import { SchoolMaterialTransferRequestRepo } from '../repo';
import { FormerMembershipUc } from './former-membership.uc';

describe('FormerMembershipUc', () => {
	let module: TestingModule;
	let uc: FormerMembershipUc;
	let courseService: DeepMocked<CourseService>;
	let groupService: DeepMocked<GroupService>;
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
				{ provide: CourseService, useValue: createMock<CourseService>() },
				{ provide: GroupService, useValue: createMock<GroupService>() },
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
		courseService = module.get(CourseService);
		groupService = module.get(GroupService);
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

	const setupUser = (schoolId: string | undefined = currentSchoolId, permissionsGranted = true) => {
		const user = { id: userId, school: schoolId ? { id: schoolId } : undefined } as any;
		authorizationService.getUserWithPermissions.mockResolvedValueOnce(user);
		authorizationService.hasAllPermissions.mockReturnValue(permissionsGranted);

		return user;
	};

	const buildCourse = (props: { isFormerTeacher?: boolean } = {}) => {
		const course = {
			id: new ObjectId().toHexString(),
			name: 'Biologie 9',
			school: { id: oldSchoolId, name: 'Old School' },
		} as any;
		courseService.isFormerTeacher.mockResolvedValueOnce(props.isFormerTeacher ?? true);

		return course;
	};

	const setupFormerRoom = () => {
		const roomId = new ObjectId().toHexString();
		const groupId = new ObjectId().toHexString();
		groupService.findFormerRoomGroupsOfUser.mockResolvedValueOnce([
			{ groupId, schoolId: oldSchoolId, schoolName: 'Old School' },
		]);
		roomMembershipService.getRoomIdByUserGroupId.mockResolvedValueOnce(roomId);
		roomService.getSingleRoom.mockResolvedValueOnce({
			id: roomId,
			name: 'Fachschaft Bio',
			schoolId: oldSchoolId,
		} as any);

		return { roomId, groupId };
	};

	const setupNoFormerRooms = () => {
		groupService.findFormerRoomGroupsOfUser.mockResolvedValueOnce([]);
	};

	describe('list', () => {
		it('returns the former courses and rooms of the user', async () => {
			const course = buildCourse();
			courseService.findByFormerTeacher.mockResolvedValueOnce([course]);
			const { roomId } = setupFormerRoom();

			const result = await uc.list(userId);

			expect(courseService.findByFormerTeacher).toHaveBeenCalledWith(userId);
			expect(groupService.findFormerRoomGroupsOfUser).toHaveBeenCalledWith(userId);
			expect(result).toEqual([
				{ type: 'course', refId: course.id, name: 'Biologie 9', schoolId: oldSchoolId, schoolName: 'Old School' },
				{ type: 'room', refId: roomId, name: 'Fachschaft Bio', schoolId: oldSchoolId, schoolName: 'Old School' },
			]);
		});

		it('returns an empty list if there are no former memberships', async () => {
			courseService.findByFormerTeacher.mockResolvedValueOnce([]);
			setupNoFormerRooms();

			const result = await uc.list(userId);

			expect(result).toEqual([]);
		});

		it('ignores room groups without a room', async () => {
			courseService.findByFormerTeacher.mockResolvedValueOnce([]);
			groupService.findFormerRoomGroupsOfUser.mockResolvedValueOnce([{ groupId: new ObjectId().toHexString() }]);
			roomMembershipService.getRoomIdByUserGroupId.mockResolvedValueOnce(null);

			const result = await uc.list(userId);

			expect(result).toEqual([]);
		});

		it('ignores rooms that were deleted in the meantime', async () => {
			courseService.findByFormerTeacher.mockResolvedValueOnce([]);
			groupService.findFormerRoomGroupsOfUser.mockResolvedValueOnce([{ groupId: new ObjectId().toHexString() }]);
			roomMembershipService.getRoomIdByUserGroupId.mockResolvedValueOnce(new ObjectId().toHexString());
			roomService.getSingleRoom.mockRejectedValueOnce(new NotFoundException());

			const result = await uc.list(userId);

			expect(result).toEqual([]);
		});
	});

	describe('transfer', () => {
		it('throws BadRequestException if the user has no school', async () => {
			setupUser(null as any);

			await expect(uc.transfer(userId, 'course', new ObjectId().toHexString())).rejects.toThrow(BadRequestException);
		});

		describe('when transferring a course', () => {
			it('copies the course, removes the former teacher and records an audit entry', async () => {
				setupUser();
				const course = buildCourse();
				const newCourseId = new ObjectId().toHexString();
				courseService.findById.mockResolvedValueOnce(course);
				courseCopyService.copyCourse.mockResolvedValueOnce({
					status: CopyStatusEnum.SUCCESS,
					copyEntity: { id: newCourseId } as any,
				} as any);

				const result = await uc.transfer(userId, 'course', course.id);

				expect(result).toMatchObject({ success: true, type: 'course', refId: course.id, newRefId: newCourseId });
				expect(authorizationService.hasAllPermissions).toHaveBeenCalledWith(expect.anything(), [
					Permission.COURSE_CREATE,
				]);
				expect(courseCopyService.copyCourse).toHaveBeenCalledWith({ userId, courseId: course.id });
				expect(courseService.removeFormerTeacher).toHaveBeenCalledWith(userId, course.id);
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

			it('returns and records the files that could not be copied', async () => {
				setupUser();
				const course = buildCourse();
				courseService.findById.mockResolvedValueOnce(course);
				courseCopyService.copyCourse.mockImplementationOnce(() => {
					FileCopyRetryContext.recordFailedFiles(['arbeitsblatt.pdf']);

					return Promise.resolve({ status: CopyStatusEnum.PARTIAL, copyEntity: { id: 'new-course-id' } } as any);
				});

				const result = await uc.transfer(userId, 'course', course.id);

				expect(result.success).toBe(true);
				expect(result.failedFiles).toEqual(['arbeitsblatt.pdf']);
				expect(courseService.removeFormerTeacher).toHaveBeenCalledWith(userId, course.id);
				expect(transferRequestRepo.create).toHaveBeenCalledWith(
					expect.objectContaining({ status: 'completed', failedFiles: ['arbeitsblatt.pdf'] })
				);
			});

			it('throws ForbiddenException if the user is not a former teacher of the course', async () => {
				setupUser();
				courseService.findById.mockResolvedValueOnce(buildCourse({ isFormerTeacher: false }));

				await expect(uc.transfer(userId, 'course', new ObjectId().toHexString())).rejects.toThrow(ForbiddenException);
				expect(courseCopyService.copyCourse).not.toHaveBeenCalled();
			});

			it('throws ForbiddenException if the user is not allowed to create courses', async () => {
				setupUser(currentSchoolId, false);
				courseService.findById.mockResolvedValueOnce(buildCourse());

				await expect(uc.transfer(userId, 'course', new ObjectId().toHexString())).rejects.toThrow(ForbiddenException);
				expect(courseCopyService.copyCourse).not.toHaveBeenCalled();
			});

			it('throws BadRequestException and keeps the former teacher if the course copy fails', async () => {
				setupUser();
				courseService.findById.mockResolvedValueOnce(buildCourse());
				courseCopyService.copyCourse.mockResolvedValueOnce({ status: CopyStatusEnum.FAIL } as any);

				await expect(uc.transfer(userId, 'course', new ObjectId().toHexString())).rejects.toThrow(BadRequestException);
				expect(courseService.removeFormerTeacher).not.toHaveBeenCalled();
				expect(transferRequestRepo.create).not.toHaveBeenCalled();
			});
		});

		describe('when transferring a room', () => {
			it('copies the room, removes the former user and records an audit entry', async () => {
				setupUser();
				const { roomId, groupId } = setupFormerRoom();
				const newRoomId = new ObjectId().toHexString();
				sagaService.executeSaga.mockResolvedValueOnce({
					roomCopied: { id: newRoomId, name: 'Fachschaft Bio (1)' },
					boardsCopied: [],
				});

				const result = await uc.transfer(userId, 'room', roomId);

				expect(result).toMatchObject({ success: true, type: 'room', refId: roomId, newRefId: newRoomId });
				expect(authorizationService.hasAllPermissions).toHaveBeenCalledWith(expect.anything(), [
					Permission.SCHOOL_CREATE_ROOM,
				]);
				expect(sagaService.executeSaga).toHaveBeenCalledWith('roomCopy', { userId, roomId });
				expect(groupService.removeFormerUserFromGroup).toHaveBeenCalledWith(userId, groupId);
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

			it('throws ForbiddenException if the room is not a former room of the user', async () => {
				setupUser();
				setupNoFormerRooms();

				await expect(uc.transfer(userId, 'room', new ObjectId().toHexString())).rejects.toThrow(ForbiddenException);
				expect(sagaService.executeSaga).not.toHaveBeenCalled();
			});

			it('throws ForbiddenException if the user is not allowed to create rooms', async () => {
				setupUser(currentSchoolId, false);
				const { roomId } = setupFormerRoom();

				await expect(uc.transfer(userId, 'room', roomId)).rejects.toThrow(ForbiddenException);
				expect(sagaService.executeSaga).not.toHaveBeenCalled();
			});

			it('throws BadRequestException and keeps the former user if the room copy fails', async () => {
				setupUser();
				const { roomId } = setupFormerRoom();
				sagaService.executeSaga.mockResolvedValueOnce({} as any);

				await expect(uc.transfer(userId, 'room', roomId)).rejects.toThrow(BadRequestException);
				expect(groupService.removeFormerUserFromGroup).not.toHaveBeenCalled();
				expect(transferRequestRepo.create).not.toHaveBeenCalled();
			});
		});
	});

	describe('transferAll', () => {
		it('transfers all items and aggregates the results', async () => {
			const course = buildCourse();
			const failingCourse = buildCourse();
			courseService.findByFormerTeacher.mockResolvedValueOnce([course, failingCourse]);
			setupNoFormerRooms();

			setupUser();
			courseService.findById.mockResolvedValueOnce(course);
			courseCopyService.copyCourse.mockResolvedValueOnce({
				status: CopyStatusEnum.SUCCESS,
				copyEntity: { id: new ObjectId().toHexString() } as any,
			} as any);

			setupUser();
			courseService.findById.mockResolvedValueOnce(failingCourse);
			courseCopyService.copyCourse.mockResolvedValueOnce({ status: CopyStatusEnum.FAIL } as any);

			const result = await uc.transferAll(userId);

			expect(result).toMatchObject({ total: 2, transferred: 1, failed: 1 });
			expect(result.results[0]).toMatchObject({ success: true, refId: course.id });
			expect(result.results[1]).toMatchObject({
				success: false,
				refId: failingCourse.id,
				error: 'Failed to copy course to new school.',
			});
		});

		it('does not expose the message of an unexpected error', async () => {
			const course = buildCourse();
			courseService.findByFormerTeacher.mockResolvedValueOnce([course]);
			setupNoFormerRooms();
			setupUser();
			courseService.findById.mockRejectedValueOnce(new Error('connection to db-host-17 lost'));

			const result = await uc.transferAll(userId);

			expect(result.results[0]).toMatchObject({ success: false, error: 'Transfer failed' });
		});
	});

	describe('discard', () => {
		it('removes the former teacher of a course and records an audit entry', async () => {
			setupUser();
			const course = buildCourse();
			courseService.findById.mockResolvedValueOnce(course);

			await uc.discard(userId, 'course', course.id);

			expect(courseService.removeFormerTeacher).toHaveBeenCalledWith(userId, course.id);
			expect(courseCopyService.copyCourse).not.toHaveBeenCalled();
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

			await expect(uc.discard(userId, 'course', new ObjectId().toHexString())).rejects.toThrow(NotFoundException);
		});

		it('throws ForbiddenException if the user is not a former teacher of the course', async () => {
			setupUser();
			courseService.findById.mockResolvedValueOnce(buildCourse({ isFormerTeacher: false }));

			await expect(uc.discard(userId, 'course', new ObjectId().toHexString())).rejects.toThrow(ForbiddenException);
			expect(courseService.removeFormerTeacher).not.toHaveBeenCalled();
		});

		it('removes the former user of a room and records an audit entry', async () => {
			setupUser();
			const { roomId, groupId } = setupFormerRoom();

			await uc.discard(userId, 'room', roomId);

			expect(groupService.removeFormerUserFromGroup).toHaveBeenCalledWith(userId, groupId);
			expect(sagaService.executeSaga).not.toHaveBeenCalled();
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

		it('throws ForbiddenException if the room is not a former room of the user', async () => {
			setupUser();
			setupNoFormerRooms();

			await expect(uc.discard(userId, 'room', new ObjectId().toHexString())).rejects.toThrow(ForbiddenException);
			expect(groupService.removeFormerUserFromGroup).not.toHaveBeenCalled();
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
			await expect(uc.discard(userId, 'course', new ObjectId().toHexString())).rejects.toThrow(
				FeatureDisabledLoggableException
			);
		});
	});
});
