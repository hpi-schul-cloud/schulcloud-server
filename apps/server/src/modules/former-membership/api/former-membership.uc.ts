import { AuthorizationService } from '@modules/authorization';
import { CopyStatusEnum } from '@modules/copy-helper';
import { CourseEntity } from '@modules/course/repo/course.entity';
import { CourseService } from '@modules/course';
import { CourseCopyService } from '@modules/learnroom';
import { GroupEntity, GroupEntityTypes } from '@modules/group/entity';
import { RoomMembershipService } from '@modules/room-membership';
import { RoomService } from '@modules/room';
import { SagaService } from '@modules/saga';
import { User, USER_PUBLIC_API_CONFIG_TOKEN, UserPublicApiConfig, UserService } from '@modules/user';
import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { FeatureDisabledLoggableException } from '@shared/common/loggable-exception';
import { Permission } from '@shared/domain/interface';
import { EntityId } from '@shared/domain/types';
import { EntityManager, ObjectId } from '@mikro-orm/mongodb';
import {
	FormerMembershipListItemResponse,
	TransferAllFormerMembershipsResponse,
	TransferFormerMembershipResponse,
} from './dto';
import { FormerMembershipType, SchoolMaterialTransferRequestEntity, SchoolMaterialTransferRequestRepo } from '../repo';

@Injectable()
export class FormerMembershipUc {
	constructor(
		private readonly em: EntityManager,
		private readonly userService: UserService,
		private readonly courseService: CourseService,
		private readonly roomService: RoomService,
		private readonly roomMembershipService: RoomMembershipService,
		private readonly courseCopyService: CourseCopyService,
		private readonly sagaService: SagaService,
		private readonly transferRequestRepo: SchoolMaterialTransferRequestRepo,
		private readonly authorizationService: AuthorizationService,
		@Inject(USER_PUBLIC_API_CONFIG_TOKEN) private readonly userConfig: UserPublicApiConfig
	) {}

	/**
	 * Lists former course and room memberships for the given user dynamically:
	 * - Courses: where user is in teacherIds and course.school != user.schoolId
	 * - Rooms: where user is in room group users and group.organization != user.schoolId
	 */
	public async list(userId: EntityId): Promise<FormerMembershipListItemResponse[]> {
		this.checkFeatureEnabled();

		const user = await this.userService.findById(userId);
		const currentSchoolId = user?.schoolId;

		if (!currentSchoolId) {
			return [];
		}

		const items: FormerMembershipListItemResponse[] = [];

		// 1. Dynamic Courses
		const courses = await this.em.find(
			CourseEntity,
			{
				teachers: userId,
				school: { $ne: currentSchoolId },
			},
			{ populate: ['school'] }
		);

		for (const course of courses) {
			const school = course.school as { id?: string; name?: string } | undefined;
			const courseSchoolId = school?.id ?? '';
			items.push(
				new FormerMembershipListItemResponse({
					type: 'course',
					refId: course.id,
					name: course.name,
					schoolId: courseSchoolId.toString(),
					schoolName: school?.name,
				})
			);
		}

		// 2. Dynamic Rooms
		const roomGroups = await this.em.find(
			GroupEntity,
			{
				type: GroupEntityTypes.ROOM,
				users: { user: new ObjectId(userId) },
				organization: { $ne: currentSchoolId },
			},
			{ populate: ['organization'] }
		);

		for (const group of roomGroups) {
			const roomId = await this.roomMembershipService.getRoomIdByUserGroupId(group.id);
			if (!roomId) continue;

			try {
				const room = await this.roomService.getSingleRoom(roomId);
				items.push(
					new FormerMembershipListItemResponse({
						type: 'room',
						refId: roomId,
						name: room.name,
						schoolId: room.schoolId ?? group.organization?.id ?? '',
						schoolName: group.organization?.name,
					})
				);
			} catch {
				// Room might have been deleted in the meantime
			}
		}

		return items;
	}

	/**
	 * Directly transfers a former course or room membership into the current user's new school:
	 * 1. Deep copies the course or room into the user's current school.
	 * 2. Unlinks the user from the origin school's course or room group.
	 * 3. Records an audit entry in school_material_transfer_requests.
	 */
	public async transfer(
		userId: EntityId,
		type: FormerMembershipType,
		refId: EntityId
	): Promise<TransferFormerMembershipResponse> {
		this.checkFeatureEnabled();

		const user = await this.authorizationService.getUserWithPermissions(userId);
		const currentSchoolId = user.school?.id;

		if (!currentSchoolId) {
			throw new BadRequestException('User is not assigned to a school.');
		}

		let name = '';
		let originSchoolId = '';
		let newRefId: EntityId | undefined;

		if (type === 'course') {
			const course = await this.courseService.findById(refId);
			if (!course) {
				throw new NotFoundException(`Course ${refId} not found.`);
			}
			({ name } = course);
			const school = course.school as { id?: string } | undefined;
			originSchoolId = school?.id ?? '';

			this.checkIsFormerCourseTeacher(user, course.getTeacherIds(), originSchoolId);
			this.checkHasPermissions(user, [Permission.COURSE_CREATE]);

			const copyStatus = await this.courseCopyService.copyCourse({
				userId,
				courseId: refId,
			});

			if (copyStatus.status === CopyStatusEnum.FAIL) {
				throw new BadRequestException('Failed to copy course to new school.');
			}

			newRefId = copyStatus.copyEntity?.id;

			// Unlink teacher from origin course
			await this.em.nativeUpdate(
				CourseEntity,
				{ _id: new ObjectId(refId) },
				// eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-argument
				{ $pull: { teacherIds: new ObjectId(userId) } } as any
			);
		} else {
			let roomId = refId;
			let room = await this.roomService.getSingleRoom(roomId).catch(() => null);
			if (!room) {
				const resolvedRoomId = await this.roomMembershipService.getRoomIdByUserGroupId(refId);
				if (resolvedRoomId) {
					roomId = resolvedRoomId;
					room = await this.roomService.getSingleRoom(roomId).catch(() => null);
				}
			}

			if (!room) {
				throw new NotFoundException(`Room ${refId} not found.`);
			}

			({ name } = room);
			originSchoolId = room.schoolId;

			const roomPermissions = await this.getRoomPermissionsOfMember(user, roomId, originSchoolId);
			if (!roomPermissions.includes(Permission.ROOM_COPY_ROOM)) {
				throw new ForbiddenException('User is not allowed to copy this room.');
			}
			this.checkHasPermissions(user, [Permission.SCHOOL_CREATE_ROOM]);

			const sagaResult = await this.sagaService.executeSaga('roomCopy', {
				userId,
				roomId,
			});

			newRefId = sagaResult?.roomCopied?.id;
			if (!newRefId) {
				throw new BadRequestException('Failed to copy room to new school.');
			}

			// Unlink member from origin room
			await this.roomMembershipService.removeMembersFromRoom(roomId, [userId]).catch(() => null);
		}

		// Save audit log
		await this.transferRequestRepo.create(
			new SchoolMaterialTransferRequestEntity({
				requesterUserId: userId,
				requesterSchoolId: currentSchoolId,
				originSchoolId,
				type,
				refId,
				targetRefId: newRefId,
				name,
				status: 'completed',
				transferredAt: new Date(),
			})
		);

		return new TransferFormerMembershipResponse({
			success: true,
			type,
			refId,
			newRefId,
		});
	}

	/**
	 * Bulk transfers all available former course and room memberships into the user's current school.
	 */
	public async transferAll(userId: EntityId): Promise<TransferAllFormerMembershipsResponse> {
		this.checkFeatureEnabled();

		const items = await this.list(userId);
		const results: TransferFormerMembershipResponse[] = [];
		let transferred = 0;
		let failed = 0;

		for (const item of items) {
			try {
				const result = await this.transfer(userId, item.type, item.refId);
				results.push(result);
				transferred++;
			} catch (err: unknown) {
				const errorMessage = err instanceof Error ? err.message : 'Transfer failed';
				results.push(
					new TransferFormerMembershipResponse({
						success: false,
						type: item.type,
						refId: item.refId,
						error: errorMessage,
					})
				);
				failed++;
			}
		}

		return new TransferAllFormerMembershipsResponse({
			total: items.length,
			transferred,
			failed,
			results,
		});
	}

	/**
	 * Discard a former membership: Teacher declines to transfer it.
	 * Cleans up the teacher from the old course/group and creates an audit record.
	 */
	public async discard(userId: EntityId, type: FormerMembershipType, refId: EntityId): Promise<void> {
		this.checkFeatureEnabled();

		const user = await this.authorizationService.getUserWithPermissions(userId);
		let name = '';
		let originSchoolId = '';

		if (type === 'course') {
			const course = await this.courseService.findById(refId).catch(() => null);
			if (!course) {
				throw new NotFoundException(`Course ${refId} not found.`);
			}
			({ name } = course);
			const school = course.school as { id?: string } | undefined;
			originSchoolId = school?.id ?? '';

			this.checkIsFormerCourseTeacher(user, course.getTeacherIds(), originSchoolId);

			await this.em.nativeUpdate(
				CourseEntity,
				{ _id: new ObjectId(refId) },
				// eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-argument
				{ $pull: { teacherIds: new ObjectId(userId) } } as any
			);
		} else {
			let roomId = refId;
			let room = await this.roomService.getSingleRoom(roomId).catch(() => null);
			if (!room) {
				const resolved = await this.roomMembershipService.getRoomIdByUserGroupId(refId);
				if (resolved) {
					roomId = resolved;
					room = await this.roomService.getSingleRoom(roomId).catch(() => null);
				}
			}
			if (!room) {
				throw new NotFoundException(`Room ${refId} not found.`);
			}
			({ name } = room);
			originSchoolId = room.schoolId;

			await this.getRoomPermissionsOfMember(user, roomId, originSchoolId);

			await this.roomMembershipService.removeMembersFromRoom(roomId, [userId]).catch(() => null);
		}

		await this.transferRequestRepo.create(
			new SchoolMaterialTransferRequestEntity({
				requesterUserId: userId,
				requesterSchoolId: user.school?.id,
				originSchoolId,
				type,
				refId,
				name,
				status: 'discarded',
				transferredAt: new Date(),
			})
		);
	}

	private checkIsFormerCourseTeacher(user: User, teacherIds: EntityId[], courseSchoolId: EntityId): void {
		if (!teacherIds.includes(user.id) || this.isSchoolOfUser(user, courseSchoolId)) {
			throw new ForbiddenException('Course is not a former membership of the user.');
		}
	}

	private async getRoomPermissionsOfMember(
		user: User,
		roomId: EntityId,
		roomSchoolId: EntityId
	): Promise<Permission[]> {
		const roomAuthorizable = await this.roomMembershipService.getRoomAuthorizable(roomId);
		const member = roomAuthorizable.members.find((m) => m.userId === user.id);

		if (!member || this.isSchoolOfUser(user, roomSchoolId)) {
			throw new ForbiddenException('Room is not a former membership of the user.');
		}

		return member.roles.flatMap((role) => role.permissions ?? []);
	}

	private checkHasPermissions(user: User, permissions: Permission[]): void {
		if (!this.authorizationService.hasAllPermissions(user, permissions)) {
			throw new ForbiddenException('User is missing permissions to copy into the current school.');
		}
	}

	private isSchoolOfUser(user: User, schoolId: EntityId): boolean {
		const secondarySchoolIds = (user.secondarySchools ?? []).map(({ school }) => school.id);

		return [user.school?.id, ...secondarySchoolIds].includes(schoolId);
	}

	private checkFeatureEnabled(): void {
		if (!this.userConfig.featureSchoolMaterialTransferEnabled) {
			throw new FeatureDisabledLoggableException('FEATURE_SCHOOL_MATERIAL_TRANSFER_ENABLED');
		}
	}
}
