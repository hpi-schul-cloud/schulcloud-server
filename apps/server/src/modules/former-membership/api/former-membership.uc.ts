import { FileCopyRetryContext, FileCopyRetryOptions } from '@infra/files-storage-amqp-client';
import { AuthorizationService } from '@modules/authorization';
import { CopyStatusEnum } from '@modules/copy-helper';
import { CourseService } from '@modules/course';
import { GroupService } from '@modules/group';
import { CourseCopyService } from '@modules/learnroom';
import { RoomService } from '@modules/room';
import { RoomMembershipService } from '@modules/room-membership';
import { SagaService } from '@modules/saga';
import { User, USER_PUBLIC_API_CONFIG_TOKEN, UserPublicApiConfig } from '@modules/user';
import { BadRequestException, ForbiddenException, HttpException, Inject, Injectable } from '@nestjs/common';
import { FeatureDisabledLoggableException } from '@shared/common/loggable-exception';
import { Permission } from '@shared/domain/interface';
import { EntityId } from '@shared/domain/types';
import { FormerMembershipType, SchoolMaterialTransferRequestEntity, SchoolMaterialTransferRequestRepo } from '../repo';
import {
	FormerMembershipListItemResponse,
	TransferAllFormerMembershipsResponse,
	TransferFormerMembershipResponse,
} from './dto';

interface FormerRoom {
	roomId: EntityId;
	groupId: EntityId;
	name: string;
	schoolId: EntityId;
	schoolName?: string;
}

/**
 * A file that could not be copied is tried again during the transfer.
 * The budget is shared by all files of one request, so the request stays below its timeout.
 */
export const FILE_COPY_RETRY_OPTIONS: FileCopyRetryOptions = {
	budgetMs: 20000,
	delayMs: 5000,
	maxAttempts: 3,
};

@Injectable()
export class FormerMembershipUc {
	constructor(
		private readonly courseService: CourseService,
		private readonly groupService: GroupService,
		private readonly roomService: RoomService,
		private readonly roomMembershipService: RoomMembershipService,
		private readonly courseCopyService: CourseCopyService,
		private readonly sagaService: SagaService,
		private readonly transferRequestRepo: SchoolMaterialTransferRequestRepo,
		private readonly authorizationService: AuthorizationService,
		@Inject(USER_PUBLIC_API_CONFIG_TOKEN) private readonly userConfig: UserPublicApiConfig
	) {}

	/**
	 * Lists the former course and room memberships of the user.
	 * They are recorded when the user changes the school: the user loses the access to the course or room,
	 * but is remembered as former teacher of the course or as former user of the room group.
	 */
	public async list(userId: EntityId): Promise<FormerMembershipListItemResponse[]> {
		this.checkFeatureEnabled();

		const [courses, rooms] = await Promise.all([
			this.courseService.findByFormerTeacher(userId),
			this.findFormerRooms(userId),
		]);

		const courseItems = courses.map(
			(course) =>
				new FormerMembershipListItemResponse({
					type: 'course',
					refId: course.id,
					name: course.name,
					schoolId: course.school.id,
					schoolName: course.school.name,
				})
		);
		const roomItems = rooms.map(
			(room) =>
				new FormerMembershipListItemResponse({
					type: 'room',
					refId: room.roomId,
					name: room.name,
					schoolId: room.schoolId,
					schoolName: room.schoolName,
				})
		);

		return [...courseItems, ...roomItems];
	}

	/**
	 * Transfers a former course or room into the current school of the user:
	 * 1. Deep copies the course or room into the current school.
	 * 2. Removes the former membership, the original stays at the origin school.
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
		let failedFiles: string[] = [];

		if (type === 'course') {
			const course = await this.courseService.findById(refId);
			({ name } = course);
			originSchoolId = course.school.id;

			await this.checkIsFormerTeacher(userId, refId);
			this.checkHasPermissions(user, [Permission.COURSE_CREATE]);

			const copy = await FileCopyRetryContext.run(FILE_COPY_RETRY_OPTIONS, () =>
				this.courseCopyService.copyCourse({ userId, courseId: refId })
			);
			const copyStatus = copy.result;
			({ failedFiles } = copy);

			if (copyStatus.status === CopyStatusEnum.FAIL) {
				throw new BadRequestException('Failed to copy course to new school.');
			}

			newRefId = copyStatus.copyEntity?.id;

			await this.courseService.removeFormerTeacher(userId, refId);
		} else {
			const formerRoom = await this.getFormerRoom(userId, refId);
			({ name } = formerRoom);
			originSchoolId = formerRoom.schoolId;

			this.checkHasPermissions(user, [Permission.SCHOOL_CREATE_ROOM]);

			const copy = await FileCopyRetryContext.run(FILE_COPY_RETRY_OPTIONS, () =>
				this.sagaService.executeSaga('roomCopy', { userId, roomId: refId })
			);
			const sagaResult = copy.result;
			({ failedFiles } = copy);

			newRefId = sagaResult?.roomCopied?.id;
			if (!newRefId) {
				throw new BadRequestException('Failed to copy room to new school.');
			}

			await this.groupService.removeFormerUserFromGroup(userId, formerRoom.groupId);
		}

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
				failedFiles: failedFiles.length > 0 ? failedFiles : undefined,
				transferredAt: new Date(),
			})
		);

		return new TransferFormerMembershipResponse({
			success: true,
			type,
			refId,
			newRefId,
			failedFiles: failedFiles.length > 0 ? failedFiles : undefined,
		});
	}

	/**
	 * Transfers all former courses and rooms of the user into the current school.
	 */
	public async transferAll(userId: EntityId): Promise<TransferAllFormerMembershipsResponse> {
		this.checkFeatureEnabled();

		// one retry budget for all items, so the request stays below its timeout
		const { result } = await FileCopyRetryContext.run(FILE_COPY_RETRY_OPTIONS, () => this.transferAllItems(userId));

		return result;
	}

	private async transferAllItems(userId: EntityId): Promise<TransferAllFormerMembershipsResponse> {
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
				const errorMessage = err instanceof HttpException ? err.message : 'Transfer failed';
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

		return new TransferAllFormerMembershipsResponse({ total: items.length, transferred, failed, results });
	}

	/**
	 * Discards a former membership without copying. The original stays at the origin school.
	 */
	public async discard(userId: EntityId, type: FormerMembershipType, refId: EntityId): Promise<void> {
		this.checkFeatureEnabled();

		const user = await this.authorizationService.getUserWithPermissions(userId);
		let name = '';
		let originSchoolId = '';

		if (type === 'course') {
			const course = await this.courseService.findById(refId);
			({ name } = course);
			originSchoolId = course.school.id;

			await this.checkIsFormerTeacher(userId, refId);

			await this.courseService.removeFormerTeacher(userId, refId);
		} else {
			const formerRoom = await this.getFormerRoom(userId, refId);
			({ name } = formerRoom);
			originSchoolId = formerRoom.schoolId;

			await this.groupService.removeFormerUserFromGroup(userId, formerRoom.groupId);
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

	private async findFormerRooms(userId: EntityId): Promise<FormerRoom[]> {
		const formerRoomGroups = await this.groupService.findFormerRoomGroupsOfUser(userId);

		const formerRooms = await Promise.all(
			formerRoomGroups.map(async (group): Promise<FormerRoom | undefined> => {
				const roomId = await this.roomMembershipService.getRoomIdByUserGroupId(group.groupId);
				if (!roomId) {
					return undefined;
				}

				// The room might have been deleted in the meantime.
				const room = await this.roomService.getSingleRoom(roomId).catch(() => undefined);
				if (!room) {
					return undefined;
				}

				return {
					roomId,
					groupId: group.groupId,
					name: room.name,
					schoolId: room.schoolId,
					schoolName: group.schoolName,
				};
			})
		);

		return formerRooms.filter((room): room is FormerRoom => room !== undefined);
	}

	private async getFormerRoom(userId: EntityId, roomId: EntityId): Promise<FormerRoom> {
		const formerRooms = await this.findFormerRooms(userId);
		const formerRoom = formerRooms.find((room) => room.roomId === roomId);

		if (!formerRoom) {
			throw new ForbiddenException('Room is not a former membership of the user.');
		}

		return formerRoom;
	}

	private async checkIsFormerTeacher(userId: EntityId, courseId: EntityId): Promise<void> {
		const isFormerTeacher = await this.courseService.isFormerTeacher(userId, courseId);

		if (!isFormerTeacher) {
			throw new ForbiddenException('Course is not a former membership of the user.');
		}
	}

	private checkHasPermissions(user: User, permissions: Permission[]): void {
		if (!this.authorizationService.hasAllPermissions(user, permissions)) {
			throw new ForbiddenException('User is missing permissions to copy into the current school.');
		}
	}

	private checkFeatureEnabled(): void {
		if (!this.userConfig.featureSchoolMaterialTransferEnabled) {
			throw new FeatureDisabledLoggableException('FEATURE_SCHOOL_MATERIAL_TRANSFER_ENABLED');
		}
	}
}
