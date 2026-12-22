import { createMock } from '@golevelup/ts-jest';
import { FilesStorageClientAdapterService } from '@infra/files-storage-amqp-client';
import { EntityManager, ObjectId } from '@mikro-orm/mongodb';
import { CourseEntity } from '@modules/course/repo';
import { courseEntityFactory } from '@modules/course/testing';
import { GroupEntity, GroupEntityTypes } from '@modules/group/entity';
import { groupEntityFactory } from '@modules/group/testing';
import { boardFactory } from '@modules/learnroom/testing';
import { roomMembershipEntityFactory } from '@modules/room-membership/testing';
import { RoomEntity } from '@modules/room/repo';
import { roomEntityFactory } from '@modules/room/testing/room-entity.factory';
import { RoomRolesTestFactory } from '@modules/room/testing/room-roles.test.factory';
import { schoolEntityFactory } from '@modules/school/testing';
import { ServerTestModule } from '@modules/server';
import { USER_PUBLIC_API_CONFIG_TOKEN, type UserPublicApiConfig } from '@modules/user';
import { User } from '@modules/user/repo';
import { HttpStatus, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { cleanupCollections } from '@testing/cleanup-collections';
import { UserAndAccountTestFactory } from '@testing/factory/user-and-account.test.factory';
import { TestApiClient } from '@testing/test-api-client';
import { UserChangedSchoolHandlerService } from '../../../course/domain/service/user-changed-school-handler.service';
import { UserChangedSchoolGroupHandlerService } from '../../../group/service/user-changed-school-group-handler.service';
import { UserChangedSchoolEvent } from '../../../user/domain/events/user-changed-school.event';
import { SchoolMaterialTransferRequestEntity } from '../../repo';
import {
	type FormerMembershipListItemResponse,
	type TransferAllFormerMembershipsResponse,
	type TransferFormerMembershipResponse,
} from '../dto';

describe('Former memberships (API)', () => {
	let app: INestApplication;
	let em: EntityManager;
	let testApiClient: TestApiClient;
	let roomsApiClient: TestApiClient;
	let config: UserPublicApiConfig;
	let courseHandler: UserChangedSchoolHandlerService;
	let groupHandler: UserChangedSchoolGroupHandlerService;

	beforeAll(async () => {
		const moduleFixture = await Test.createTestingModule({
			imports: [ServerTestModule],
		})
			.overrideProvider(FilesStorageClientAdapterService)
			.useValue(createMock<FilesStorageClientAdapterService>())
			.compile();

		app = moduleFixture.createNestApplication();
		await app.init();
		em = app.get(EntityManager);
		testApiClient = new TestApiClient(app, 'users/me/former-memberships');
		roomsApiClient = new TestApiClient(app, 'rooms');
		config = app.get<UserPublicApiConfig>(USER_PUBLIC_API_CONFIG_TOKEN, { strict: false });
		courseHandler = app.get(UserChangedSchoolHandlerService, { strict: false });
		groupHandler = app.get(UserChangedSchoolGroupHandlerService, { strict: false });
	});

	beforeEach(async () => {
		await cleanupCollections(em);
		setFeatureEnabled(true);
	});

	afterAll(async () => {
		await app.close();
	});

	// Every module that registers the user config gets its own instance, so the flag is set on each of them.
	const setFeatureEnabled = (enabled: boolean): void => {
		const configs = [
			config,
			(courseHandler as unknown as { userConfig: UserPublicApiConfig }).userConfig,
			(groupHandler as unknown as { userConfig: UserPublicApiConfig }).userConfig,
		];
		configs.forEach((item) => {
			item.featureSchoolMaterialTransferEnabled = enabled;
		});
	};

	const changeSchool = async (user: User, oldSchoolId: string, newSchoolId: string): Promise<void> => {
		await em.nativeUpdate(User, { id: user.id }, { school: newSchoolId });
		const event = new UserChangedSchoolEvent(user.id, oldSchoolId);
		await courseHandler.handle(event);
		await groupHandler.handle(event);
		em.clear();
	};

	const setup = async () => {
		const oldSchool = schoolEntityFactory.buildWithId({ name: 'Old School' });
		const newSchool = schoolEntityFactory.buildWithId({ name: 'New School' });
		const { teacherAccount, teacherUser } = UserAndAccountTestFactory.buildTeacher({ school: oldSchool });
		const { studentAccount, studentUser } = UserAndAccountTestFactory.buildStudent({ school: oldSchool });

		const course = courseEntityFactory.buildWithId({
			name: 'Bio 9b',
			school: oldSchool,
			teachers: [teacherUser],
			students: [studentUser],
		});
		const board = boardFactory.build({ course });

		const room = roomEntityFactory.build({ name: 'Fachschaft Bio', schoolId: oldSchool.id });
		const { roomOwnerRole, roomViewerRole } = RoomRolesTestFactory.createRoomRoles();
		const userGroup = groupEntityFactory.buildWithId({
			type: GroupEntityTypes.ROOM,
			organization: oldSchool,
			users: [
				{ role: roomOwnerRole, user: teacherUser },
				{ role: roomViewerRole, user: studentUser },
			],
		});
		const roomMembership = roomMembershipEntityFactory.build({
			roomId: room.id,
			userGroupId: userGroup.id,
			schoolId: oldSchool.id,
		});

		await em
			.persist([
				oldSchool,
				newSchool,
				teacherAccount,
				teacherUser,
				studentAccount,
				studentUser,
				course,
				board,
				room,
				roomOwnerRole,
				roomViewerRole,
				userGroup,
				roomMembership,
			])
			.flush();
		em.clear();

		return { oldSchool, newSchool, teacherAccount, teacherUser, studentAccount, studentUser, course, room, userGroup };
	};

	const setupAfterTeacherChangedSchool = async () => {
		const fixtures = await setup();
		await changeSchool(fixtures.teacherUser, fixtures.oldSchool.id, fixtures.newSchool.id);
		const loggedInClient = await testApiClient.login(fixtures.teacherAccount);

		return { ...fixtures, loggedInClient };
	};

	describe('when the user is not authenticated', () => {
		it('should return 401', async () => {
			const response = await testApiClient.get();

			expect(response.status).toBe(HttpStatus.UNAUTHORIZED);
		});
	});

	describe('when the feature is disabled', () => {
		it('should return 403 for all endpoints', async () => {
			const { loggedInClient, course } = await setupAfterTeacherChangedSchool();
			setFeatureEnabled(false);

			const responses = await Promise.all([
				loggedInClient.get(),
				loggedInClient.post(`course/${course.id}/transfer`),
				loggedInClient.post('transfer-all'),
				loggedInClient.delete(`course/${course.id}`),
			]);

			expect(responses.map((response) => response.status)).toEqual([
				HttpStatus.FORBIDDEN,
				HttpStatus.FORBIDDEN,
				HttpStatus.FORBIDDEN,
				HttpStatus.FORBIDDEN,
			]);
		});
	});

	describe('when a teacher changed the school', () => {
		it('should remove the teacher from the course and the room group of the old school', async () => {
			const { course, userGroup, teacherUser, studentUser } = await setupAfterTeacherChangedSchool();

			const updatedCourse = await em.findOneOrFail(CourseEntity, course.id, {
				populate: ['teachers', 'students', 'formerTeachers'],
			});
			const updatedGroup = await em.findOneOrFail(GroupEntity, userGroup.id);

			expect(updatedCourse.getTeacherIds()).toEqual([]);
			expect(updatedCourse.getStudentIds()).toEqual([studentUser.id]);
			expect(updatedCourse.formerTeachers.getIdentifiers('id')).toEqual([teacherUser.id]);
			expect(updatedGroup.users.map((groupUser) => groupUser.user.id)).toEqual([studentUser.id]);
			expect(updatedGroup.formerUsers?.map((groupUser) => groupUser.user.id)).toEqual([teacherUser.id]);
		});

		it('should not give access to the room of the old school anymore', async () => {
			const { teacherAccount, room } = await setupAfterTeacherChangedSchool();
			const loggedInRoomsClient = await roomsApiClient.login(teacherAccount);

			const response = await loggedInRoomsClient.get(room.id);

			expect(response.status).toBe(HttpStatus.FORBIDDEN);
		});

		describe('GET /users/me/former-memberships', () => {
			it('should list the former course and room with the old school', async () => {
				const { loggedInClient, course, room, oldSchool } = await setupAfterTeacherChangedSchool();

				const response = await loggedInClient.get();

				expect(response.status).toBe(HttpStatus.OK);
				expect(response.body as FormerMembershipListItemResponse[]).toEqual([
					{ type: 'course', refId: course.id, name: 'Bio 9b', schoolId: oldSchool.id, schoolName: 'Old School' },
					{ type: 'room', refId: room.id, name: 'Fachschaft Bio', schoolId: oldSchool.id, schoolName: 'Old School' },
				]);
			});
		});

		describe('POST /users/me/former-memberships/:type/:refId/transfer', () => {
			it('should copy the course into the new school and keep the original at the old school', async () => {
				const { loggedInClient, course, teacherUser, oldSchool, newSchool } = await setupAfterTeacherChangedSchool();

				const response = await loggedInClient.post(`course/${course.id}/transfer`);

				const body = response.body as TransferFormerMembershipResponse;
				expect(response.status).toBe(HttpStatus.OK);
				expect(body).toMatchObject({ success: true, type: 'course', refId: course.id });

				em.clear();
				const copy = await em.findOneOrFail(CourseEntity, body.newRefId as string, {
					populate: ['teachers', 'students'],
				});
				expect(copy.school.id).toEqual(newSchool.id);
				expect(copy.getTeacherIds()).toEqual([teacherUser.id]);
				expect(copy.getStudentIds()).toEqual([]);

				const original = await em.findOneOrFail(CourseEntity, course.id, { populate: ['formerTeachers'] });
				expect(original.school.id).toEqual(oldSchool.id);
				expect(original.formerTeachers.getIdentifiers('id')).toEqual([]);
			});

			it('should copy the room into the new school and keep the original at the old school', async () => {
				const { loggedInClient, room, userGroup, oldSchool, newSchool } = await setupAfterTeacherChangedSchool();

				const response = await loggedInClient.post(`room/${room.id}/transfer`);

				const body = response.body as TransferFormerMembershipResponse;
				expect(response.status).toBe(HttpStatus.OK);
				expect(body).toMatchObject({ success: true, type: 'room', refId: room.id });

				em.clear();
				const copy = await em.findOneOrFail(RoomEntity, { id: body.newRefId as string });
				expect(copy.schoolId).toEqual(newSchool.id);

				const original = await em.findOneOrFail(RoomEntity, { id: room.id });
				const originalGroup = await em.findOneOrFail(GroupEntity, userGroup.id);
				expect(original.schoolId).toEqual(oldSchool.id);
				expect(originalGroup.formerUsers).toEqual([]);
			});

			it('should remove the item from the list and record the transfer', async () => {
				const { loggedInClient, course, room, teacherUser, oldSchool, newSchool } =
					await setupAfterTeacherChangedSchool();

				await loggedInClient.post(`course/${course.id}/transfer`);

				const listResponse = await loggedInClient.get();
				expect((listResponse.body as FormerMembershipListItemResponse[]).map((item) => item.refId)).toEqual([room.id]);

				em.clear();
				const records = await em.find(SchoolMaterialTransferRequestEntity, {});
				expect(records).toHaveLength(1);
				expect(records[0]).toMatchObject({
					requesterUserId: teacherUser.id,
					requesterSchoolId: newSchool.id,
					originSchoolId: oldSchool.id,
					type: 'course',
					refId: course.id,
					status: 'completed',
				});
			});

			it('should return 403 on a second transfer of the same course', async () => {
				const { loggedInClient, course } = await setupAfterTeacherChangedSchool();
				await loggedInClient.post(`course/${course.id}/transfer`);

				const response = await loggedInClient.post(`course/${course.id}/transfer`);

				expect(response.status).toBe(HttpStatus.FORBIDDEN);
			});

			it('should return 403 for a course that is not a former course of the user', async () => {
				const { loggedInClient, oldSchool } = await setupAfterTeacherChangedSchool();
				const foreignCourse = courseEntityFactory.buildWithId({ school: oldSchool });
				await em.persist(foreignCourse).flush();
				em.clear();

				const response = await loggedInClient.post(`course/${foreignCourse.id}/transfer`);

				expect(response.status).toBe(HttpStatus.FORBIDDEN);
			});

			it('should return 403 for a room that is not a former room of the user', async () => {
				const { loggedInClient, oldSchool } = await setupAfterTeacherChangedSchool();
				const foreignRoom = roomEntityFactory.build({ schoolId: oldSchool.id });
				await em.persist(foreignRoom).flush();
				em.clear();

				const response = await loggedInClient.post(`room/${foreignRoom.id}/transfer`);

				expect(response.status).toBe(HttpStatus.FORBIDDEN);
			});

			it('should return 404 for a course that does not exist', async () => {
				const { loggedInClient } = await setupAfterTeacherChangedSchool();

				const response = await loggedInClient.post(`course/${new ObjectId().toHexString()}/transfer`);

				expect(response.status).toBe(HttpStatus.NOT_FOUND);
			});

			it('should return 400 for an invalid id or type', async () => {
				const { loggedInClient, course } = await setupAfterTeacherChangedSchool();

				const invalidIdResponse = await loggedInClient.post('course/not-an-id/transfer');
				const invalidTypeResponse = await loggedInClient.post(`team/${course.id}/transfer`);

				expect(invalidIdResponse.status).toBe(HttpStatus.BAD_REQUEST);
				expect(invalidTypeResponse.status).toBe(HttpStatus.BAD_REQUEST);
			});
		});

		describe('POST /users/me/former-memberships/transfer-all', () => {
			it('should transfer the course and the room', async () => {
				const { loggedInClient } = await setupAfterTeacherChangedSchool();

				const response = await loggedInClient.post('transfer-all');

				expect(response.status).toBe(HttpStatus.OK);
				expect(response.body as TransferAllFormerMembershipsResponse).toMatchObject({
					total: 2,
					transferred: 2,
					failed: 0,
				});

				const listResponse = await loggedInClient.get();
				expect(listResponse.body).toEqual([]);
			});
		});

		describe('DELETE /users/me/former-memberships/:type/:refId', () => {
			it('should discard the course without copying it', async () => {
				const { loggedInClient, course, room } = await setupAfterTeacherChangedSchool();

				const response = await loggedInClient.delete(`course/${course.id}`);

				expect(response.status).toBe(HttpStatus.NO_CONTENT);

				const listResponse = await loggedInClient.get();
				expect((listResponse.body as FormerMembershipListItemResponse[]).map((item) => item.refId)).toEqual([room.id]);

				em.clear();
				expect(await em.count(CourseEntity, {})).toEqual(1);
				const records = await em.find(SchoolMaterialTransferRequestEntity, {});
				expect(records.map((record) => record.status)).toEqual(['discarded']);
			});

			it('should discard the room without copying it', async () => {
				const { loggedInClient, course, room } = await setupAfterTeacherChangedSchool();

				const response = await loggedInClient.delete(`room/${room.id}`);

				expect(response.status).toBe(HttpStatus.NO_CONTENT);

				const listResponse = await loggedInClient.get();
				expect((listResponse.body as FormerMembershipListItemResponse[]).map((item) => item.refId)).toEqual([
					course.id,
				]);

				em.clear();
				expect(await em.count(RoomEntity, {})).toEqual(1);
			});

			it('should return 403 for a course that is not a former course of the user', async () => {
				const { loggedInClient, oldSchool } = await setupAfterTeacherChangedSchool();
				const foreignCourse = courseEntityFactory.buildWithId({ school: oldSchool });
				await em.persist(foreignCourse).flush();
				em.clear();

				const response = await loggedInClient.delete(`course/${foreignCourse.id}`);

				expect(response.status).toBe(HttpStatus.FORBIDDEN);
			});
		});
	});

	describe('when a student changed the school', () => {
		it('should remove the student from the old school without recording a former membership', async () => {
			const { studentAccount, studentUser, oldSchool, newSchool, course, userGroup } = await setup();
			await changeSchool(studentUser, oldSchool.id, newSchool.id);
			const loggedInClient = await testApiClient.login(studentAccount);

			const response = await loggedInClient.get();

			expect(response.body).toEqual([]);

			const updatedCourse = await em.findOneOrFail(CourseEntity, course.id, {
				populate: ['students', 'formerTeachers'],
			});
			const updatedGroup = await em.findOneOrFail(GroupEntity, userGroup.id);
			expect(updatedCourse.getStudentIds()).toEqual([]);
			expect(updatedCourse.formerTeachers.getIdentifiers('id')).toEqual([]);
			expect(updatedGroup.users.map((groupUser) => groupUser.user.id)).not.toContain(studentUser.id);
			expect(updatedGroup.formerUsers ?? []).toEqual([]);
		});
	});

	describe('when the feature is disabled during the school change', () => {
		it('should remove the teacher without recording a former membership', async () => {
			const { teacherAccount, teacherUser, oldSchool, newSchool, course, userGroup } = await setup();
			setFeatureEnabled(false);
			await changeSchool(teacherUser, oldSchool.id, newSchool.id);
			setFeatureEnabled(true);
			const loggedInClient = await testApiClient.login(teacherAccount);

			const response = await loggedInClient.get();

			expect(response.body).toEqual([]);

			const updatedCourse = await em.findOneOrFail(CourseEntity, course.id, {
				populate: ['teachers', 'formerTeachers'],
			});
			const updatedGroup = await em.findOneOrFail(GroupEntity, userGroup.id);
			expect(updatedCourse.getTeacherIds()).toEqual([]);
			expect(updatedCourse.formerTeachers.getIdentifiers('id')).toEqual([]);
			expect(updatedGroup.formerUsers ?? []).toEqual([]);
		});
	});
});
