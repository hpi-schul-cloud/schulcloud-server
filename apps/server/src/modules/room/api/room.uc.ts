import { AccountService } from '@modules/account';
import { Action, AuthorizationService } from '@modules/authorization';
import { RoleName, RoomRole } from '@modules/role';
import { RoomAuthorizable, RoomMembershipService } from '@modules/room-membership';
import { RoomMemberRule } from '@modules/room-membership/authorization/room-member.rule';
import { RoomOperation, RoomRule } from '@modules/room-membership/authorization/room.rule';
import { RoomMemberAuthorizable } from '@modules/room-membership/do/room-member-authorizable.do';
import { RoomMembershipStats } from '@modules/room-membership/type/room-membership-stats.type';
import { School, SchoolService } from '@modules/school';
import { UserDo, UserService } from '@modules/user';
import { User } from '@modules/user/repo'; // TODO: Auth service should use a different type
import {
	BadRequestException,
	ForbiddenException,
	Injectable,
	InternalServerErrorException,
	NotFoundException,
} from '@nestjs/common';
import { TypeGuard } from '@shared/common/guards';
import { throwForbiddenIfFalse, throwUnauthorizedIfFalse } from '@shared/common/utils';
import { Page } from '@shared/domain/domainobject';
import { IFindOptions, Permission } from '@shared/domain/interface';
import { EntityId } from '@shared/domain/types';
import { Room, RoomService } from '../domain';
import { CreateRoomBodyParams } from './dto/request/create-room.body.params';
import { UpdateRoomBodyParams } from './dto/request/update-room.body.params';
import { RoomMemberResponse } from './dto/response/room-member.response';
import { CantAssignRoomRoleToExternalPersonLoggableException } from './loggables/cant-assign-roomrole-to-external-person.error.loggable';
import { CantChangeOwnersRoleLoggableException } from './loggables/cant-change-roomowners-role.error.loggable';
import { LockedRoomLoggableException } from './loggables/locked-room-loggable-exception';
import { RoomBoardService, RoomPermissionService } from './service';
import { RoomArchived } from './type/room-archived.type';
import { RoomStats } from './type/room-stats.type';

@Injectable()
export class RoomUc {
	constructor(
		private readonly roomService: RoomService,
		private readonly roomMembershipService: RoomMembershipService,
		private readonly userService: UserService,
		private readonly authorizationService: AuthorizationService,
		private readonly roomPermissionService: RoomPermissionService,
		private readonly schoolService: SchoolService,
		private readonly roomBoardService: RoomBoardService,
		private readonly accountService: AccountService,
		private readonly roomRule: RoomRule,
		private readonly roomMemberRule: RoomMemberRule
	) {}

	public async getRoomStats(userId: EntityId, findOptions: IFindOptions<Room>): Promise<Page<RoomStats>> {
		this.roomPermissionService.checkFeatureAdministrateRoomsEnabled();
		const user = await this.authorizationService.getUserWithPermissions(userId);
		this.authorizationService.checkOneOfPermissions(user, [Permission.SCHOOL_ADMINISTRATE_ROOMS]);

		const roomMembershipStats = await this.roomMembershipService.getRoomMembershipStatsByUsersAndRoomsSchoolId(
			user.school.id,
			findOptions.pagination
		);

		const roomIds: EntityId[] = roomMembershipStats.data
			.flatMap((membership) => membership.roomId)
			.filter((id): id is EntityId => !!id);

		const rooms = await this.roomService.getRoomsByIds(roomIds);
		const schoolIds: EntityId[] = rooms.map((room) => room.schoolId);

		const schools = await this.schoolService.getSchoolsByIds(schoolIds);
		const roomStats = this.mapRoomStats(roomMembershipStats, rooms, schools);

		return { data: roomStats, total: roomMembershipStats.total };
	}

	private mapRoomStats(membershipStats: Page<RoomMembershipStats>, rooms: Room[], schools: School[]): RoomStats[] {
		return membershipStats.data.map((membership) => {
			const room = rooms.find((r) => r.id === membership.roomId);
			const school = schools.find((s) => s.id === room?.schoolId);
			return {
				...membership,
				name: room?.name ?? '',
				schoolId: room?.schoolId ?? '',
				schoolName: school?.getProps().name ?? '',
				createdAt: room?.createdAt ?? new Date(),
				updatedAt: room?.updatedAt ?? new Date(),
				archivedAt: room?.archivedAt,
			};
		});
	}

	public async createRoom(userId: EntityId, props: CreateRoomBodyParams): Promise<Room> {
		const user = await this.authorizationService.getUserWithPermissions(userId);

		throwUnauthorizedIfFalse(this.roomRule.can('createRoom', user, null as unknown as RoomAuthorizable));

		const room = await this.roomService.createRoom({ ...props, schoolId: user.school.id });

		try {
			await this.roomMembershipService.createNewRoomMembership(room.id, userId);
			return room;
		} catch (err) {
			await this.roomService.deleteRoom(room);
			throw err;
		}
	}

	public async getSingleRoom(
		userId: EntityId,
		roomId: EntityId
	): Promise<{ room: Room; allowedOperations: Record<RoomOperation, boolean> }> {
		const user = await this.authorizationService.getUserWithPermissions(userId);
		const roomAuthorizable = await this.roomMembershipService.getRoomAuthorizable(roomId);

		const isLockedRoom = this.roomRule.isLockedRoom(user, roomAuthorizable);
		if (!isLockedRoom) {
			const room = await this.roomService.getSingleRoom(roomId);
			throw new LockedRoomLoggableException(room.name, room.id);
		}

		throwForbiddenIfFalse(this.roomRule.can('accessRoom', user, roomAuthorizable));

		const room = await this.roomService.getSingleRoom(roomId);
		const allowedOperations = this.roomRule.listAllowedOperations(user, roomAuthorizable);

		return { room, allowedOperations };
	}

	public async updateRoom(
		userId: EntityId,
		roomId: EntityId,
		props: UpdateRoomBodyParams
	): Promise<{ room: Room; allowedOperations: Record<RoomOperation, boolean> }> {
		const user = await this.authorizationService.getUserWithPermissions(userId);
		const roomAuthorizable = await this.roomMembershipService.getRoomAuthorizable(roomId);

		throwForbiddenIfFalse(this.roomRule.can('updateRoom', user, roomAuthorizable));

		const room = await this.roomService.getSingleRoom(roomId);
		await this.roomService.updateRoom(room, props);
		const allowedOperations = this.roomRule.listAllowedOperations(user, roomAuthorizable);

		return { room, allowedOperations };
	}

	public async deleteRoom(userId: EntityId, roomId: EntityId): Promise<void> {
		const user = await this.authorizationService.getUserWithPermissions(userId);
		const roomAuthorizable = await this.roomMembershipService.getRoomAuthorizable(roomId);

		throwForbiddenIfFalse(this.roomRule.can('deleteRoom', user, roomAuthorizable));

		const room = await this.roomService.getSingleRoom(roomId);
		await this.roomService.deleteRoom(room);
		await this.roomMembershipService.deleteRoomMembership(roomId);
		await this.roomBoardService.deleteRoomContent(roomId);
	}

	public async archiveRoom(currentUserId: EntityId, roomId: EntityId): Promise<void> {
		this.roomPermissionService.checkFeatureRoomArchiveEnabled();

		const user = await this.authorizationService.getUserWithPermissions(currentUserId);
		const roomAuthorizable = await this.roomMembershipService.getRoomAuthorizable(roomId);

		throwForbiddenIfFalse(this.roomRule.can('archiveRoom', user, roomAuthorizable));

		const room = await this.roomService.getSingleRoom(roomId);
		await this.roomService.archiveRoom(room);
	}

	public async unarchiveRoom(currentUserId: EntityId, roomId: EntityId): Promise<void> {
		this.roomPermissionService.checkFeatureRoomArchiveEnabled();

		const user = await this.authorizationService.getUserWithPermissions(currentUserId);
		const roomAuthorizable = await this.roomMembershipService.getRoomAuthorizable(roomId);

		throwForbiddenIfFalse(this.roomRule.can('archiveRoom', user, roomAuthorizable));

		const room = await this.roomService.getSingleRoom(roomId);
		await this.roomService.unarchiveRoom(room);
	}

	public async getArchivedRooms(userId: EntityId): Promise<RoomArchived[]> {
		this.roomPermissionService.checkFeatureRoomArchiveEnabled();

		const user = await this.authorizationService.getUserWithPermissions(userId);
		const roomAuthorizables = await this.roomMembershipService.getRoomAuthorizablesByUserId(userId);

		const rooms = await this.roomService.getRoomsByIds(roomAuthorizables.map((item) => item.roomId));
		const archivedRooms = rooms
			.filter((room) => room.isArchived)
			.sort((a, b) => (b.archivedAt?.getTime() ?? 0) - (a.archivedAt?.getTime() ?? 0));

		const archivedRoomAuthorizables = roomAuthorizables.filter((item) =>
			archivedRooms.some((room) => room.id === item.roomId)
		);
		const [ownerNameByRoomId, schoolNameById] = await Promise.all([
			this.getOwnerNameByRoomId(archivedRoomAuthorizables),
			this.getSchoolNameById(archivedRooms.map((room) => room.schoolId)),
		]);

		const result = archivedRooms
			.map((room) => {
				const roomAuthorizable = archivedRoomAuthorizables.find((item) => item.roomId === room.id);
				if (!roomAuthorizable) return null;

				return {
					room,
					allowedOperations: this.roomRule.listAllowedOperations(user, roomAuthorizable),
					totalMembers: roomAuthorizable.members.length,
					ownerName: ownerNameByRoomId.get(room.id),
					schoolName: schoolNameById.get(room.schoolId) ?? '',
				};
			})
			.filter((item) => TypeGuard.isNotNullOrUndefined(item));

		return result;
	}

	private async getOwnerNameByRoomId(roomAuthorizables: RoomAuthorizable[]): Promise<Map<EntityId, string>> {
		const ownerUserIdByRoomId = new Map<EntityId, EntityId>();
		for (const { roomId, members } of roomAuthorizables) {
			const owner = members.find((member) => member.roles.some((role) => role.name === RoleName.ROOMOWNER));
			if (owner) ownerUserIdByRoomId.set(roomId, owner.userId);
		}

		const owners = await this.userService.findByIds([...new Set(ownerUserIdByRoomId.values())], false);

		const ownerNameByRoomId = new Map<EntityId, string>();
		for (const [roomId, ownerUserId] of ownerUserIdByRoomId) {
			const owner = owners.find((user) => user.id === ownerUserId);
			if (owner) ownerNameByRoomId.set(roomId, `${owner.firstName} ${owner.lastName}`.trim());
		}

		return ownerNameByRoomId;
	}

	private async getSchoolNameById(schoolIds: EntityId[]): Promise<Map<EntityId, string>> {
		const schools = await this.schoolService.getSchoolsByIds([...new Set(schoolIds)]);

		const schoolNameById = new Map(schools.map((school) => [school.id, school.getProps().name]));

		return schoolNameById;
	}

	public async getRoomMembers(userId: EntityId, roomId: EntityId): Promise<RoomMemberResponse[]> {
		const user = await this.authorizationService.getUserWithPermissions(userId);
		const roomAuthorizable = await this.roomMembershipService.getRoomAuthorizable(roomId);

		throwForbiddenIfFalse(this.roomRule.can('getRoomMembers', user, roomAuthorizable));

		const membersResponse = await this.getRoomMembersResponse(user, roomAuthorizable);
		return membersResponse;
	}

	public async getRoomMembersRedacted(userId: EntityId, roomId: EntityId): Promise<RoomMemberResponse[]> {
		const user = await this.authorizationService.getUserWithPermissions(userId);
		const roomAuthorizable = await this.roomMembershipService.getRoomAuthorizable(roomId);

		throwForbiddenIfFalse(this.roomRule.can('getRoomMembersRedacted', user, roomAuthorizable));

		const membersResponse = await this.getRoomMembersResponse(user, roomAuthorizable);
		const redactedMembersResponse = this.handleAnonymization(membersResponse, user.school.id);
		return redactedMembersResponse;
	}

	public async getRoomApplicants(userId: EntityId, roomId: EntityId): Promise<RoomMemberResponse[]> {
		const user = await this.authorizationService.getUserWithPermissions(userId);
		const roomAuthorizable = await this.roomMembershipService.getRoomAuthorizable(roomId);

		throwForbiddenIfFalse(this.roomRule.can('manageRoomApplicants', user, roomAuthorizable));

		const applicantsResponse = await this.getRoomApplicantsResponse(user, roomAuthorizable);
		return applicantsResponse;
	}

	public async confirmApplicants(userId: EntityId, roomId: EntityId, applicantUserIds: EntityId[]): Promise<void> {
		const user = await this.authorizationService.getUserWithPermissions(userId);
		const roomAuthorizable = await this.roomMembershipService.getRoomAuthorizable(roomId);

		throwForbiddenIfFalse(this.roomRule.can('manageRoomApplicants', user, roomAuthorizable));

		await this.checkForNonApplicants(roomId, applicantUserIds);

		await this.roomMembershipService.changeRoleOfRoomMembers(roomId, applicantUserIds, RoleName.ROOMVIEWER);
	}

	public async rejectApplicants(userId: EntityId, roomId: EntityId, applicantUserIds: EntityId[]): Promise<void> {
		const user = await this.authorizationService.getUserWithPermissions(userId);
		const roomAuthorizable = await this.roomMembershipService.getRoomAuthorizable(roomId);

		throwForbiddenIfFalse(this.roomRule.can('manageRoomApplicants', user, roomAuthorizable));

		await this.checkForNonApplicants(roomId, applicantUserIds);

		await this.roomMembershipService.removeMembersFromRoom(roomId, applicantUserIds);
	}

	public async addMembersToRoom(userId: EntityId, roomId: EntityId, newUserIds: Array<EntityId>): Promise<RoomRole> {
		const user = await this.authorizationService.getUserWithPermissions(userId);
		const roomAuthorizable = await this.roomMembershipService.getRoomAuthorizable(roomId);

		throwForbiddenIfFalse(this.roomRule.can('addMembers', user, roomAuthorizable));

		const userIsStudent = user.roles.getItems().some((role) => role.name === RoleName.STUDENT);
		if (userIsStudent) {
			const usersToBeAdded = await this.userService.getUserEntitiesWithRoles(newUserIds);

			const containsExternalPersons = usersToBeAdded.some((userToBeAdded) =>
				userToBeAdded.roles.getItems().some((role) => role.name === RoleName.EXTERNALPERSON)
			);

			if (containsExternalPersons) {
				throw new ForbiddenException('Students cannot add external persons');
			}

			const containsMembersFromForeignSchool = usersToBeAdded.some(
				(userToBeAdded) => userToBeAdded.school.id !== user.school.id
			);

			if (containsMembersFromForeignSchool) {
				throw new ForbiddenException('Students cannot add users from a different school');
			}
		}

		await this.checkAreAllUsersAccessible(user, newUserIds, roomAuthorizable.schoolId);

		const roleName = await this.roomMembershipService.addMembersToRoom(roomId, newUserIds);
		return roleName;
	}

	public async addExternalPersonByEmailToRoom(userId: EntityId, roomId: EntityId, email: string): Promise<RoomRole> {
		const user = await this.authorizationService.getUserWithPermissions(userId);
		const roomAuthorizable = await this.roomMembershipService.getRoomAuthorizable(roomId);

		throwForbiddenIfFalse(this.roomRule.can('addExternalPersonByEmail', user, roomAuthorizable));

		const existingUser = await this.getUserByEmail(email);
		this.checkUserIsExternalPerson(existingUser);
		this.checkUserNotAlreadyMemberOfRoom(existingUser.id, roomAuthorizable);
		const roleName = await this.roomMembershipService.addMembersToRoom(roomId, [existingUser.id]);
		await this.roomService.sendRoomWelcomeMail(email, roomId);
		return roleName;
	}

	public async changeRolesOfMembers(
		currentUserId: EntityId,
		roomId: EntityId,
		userIds: Array<EntityId>,
		roleName: RoomRole
	): Promise<void> {
		const user = await this.authorizationService.getUserWithPermissions(currentUserId);
		const roomAuthorizable = await this.roomMembershipService.getRoomAuthorizable(roomId);

		throwForbiddenIfFalse(this.roomRule.can('changeRolesOfMembers', user, roomAuthorizable));

		await this.checkRoomRolesForExternalPersons(userIds, roleName);
		this.preventChangingOwnersRole(roomAuthorizable, userIds, currentUserId);

		await this.roomMembershipService.changeRoleOfRoomMembers(roomId, userIds, roleName);
	}

	public async passOwnership(currentUserId: EntityId, roomId: EntityId, targetUserId: EntityId): Promise<void> {
		const user = await this.authorizationService.getUserWithPermissions(currentUserId);
		const roomAuthorizable = await this.roomMembershipService.getRoomAuthorizable(roomId);
		const roomMemberAuthorizable = await this.getRoomMemberAuthorizable(roomAuthorizable, targetUserId);

		throwForbiddenIfFalse(this.roomMemberRule.can('passOwnershipTo', user, roomMemberAuthorizable));

		const currenRoomOwner = roomAuthorizable.members.find((member) =>
			member.roles.some((role) => role.name === RoleName.ROOMOWNER)
		);
		if (currenRoomOwner) {
			await this.roomMembershipService.changeRoleOfRoomMembers(roomId, [currenRoomOwner.userId], RoleName.ROOMADMIN);
		}
		await this.roomMembershipService.changeRoleOfRoomMembers(roomId, [targetUserId], RoleName.ROOMOWNER);
	}

	public async leaveRoom(currentUserId: EntityId, roomId: EntityId): Promise<void> {
		const user = await this.authorizationService.getUserWithPermissions(currentUserId);
		const roomAuthorizable = await this.roomMembershipService.getRoomAuthorizable(roomId);

		throwForbiddenIfFalse(this.roomRule.can('leaveRoom', user, roomAuthorizable));

		await this.roomMembershipService.removeMembersFromRoom(roomId, [currentUserId]);
	}

	public async removeMembersFromRoom(currentUserId: EntityId, roomId: EntityId, userIds: EntityId[]): Promise<void> {
		const user = await this.authorizationService.getUserWithPermissions(currentUserId);
		const roomAuthorizable = await this.roomMembershipService.getRoomAuthorizable(roomId);
		const roomMembers = await this.roomMembershipService.getRoomMembers(roomId);
		const roomMembersToBeDeleted = roomMembers.filter((member) => userIds.includes(member.userId));

		const roomMemberAuthorizables = await this.getRoomMemberAuthorizables(roomAuthorizable);
		for (const member of roomMembersToBeDeleted) {
			const roomMemberAuthorizable = roomMemberAuthorizables.find(
				(authorizable) => authorizable.member.userId === member.userId
			);
			if (roomMemberAuthorizable) {
				throwForbiddenIfFalse(this.roomMemberRule.can('removeMember', user, roomMemberAuthorizable));
			}
		}
		await this.roomMembershipService.removeMembersFromRoom(roomId, userIds);
	}

	private async checkForNonApplicants(roomId: EntityId, userIds: EntityId[]): Promise<void> {
		const roomMembers = await this.roomMembershipService.getRoomMembers(roomId);
		const nonApplicants = userIds.filter((userId) => {
			const member = roomMembers.find((m) => m.userId === userId);
			return member?.roomRoleName !== RoleName.ROOMAPPLICANT;
		});

		if (nonApplicants.length > 0) {
			throw new BadRequestException('One or more users are not applicants of the room');
		}
	}

	private async getRoomMembersResponse(
		currentUser: User,
		roomAuthorizable: RoomAuthorizable
	): Promise<RoomMemberResponse[]> {
		const userIds = roomAuthorizable.members.map((member) => member.userId);
		const users = (await this.userService.getUserEntitiesWithRoles(userIds)).filter((user) => !user.deletedAt);
		const members = users.filter((user) => {
			const member = roomAuthorizable.members.find((member) => member.userId === user.id);
			return member?.roles.every((role) => role.name !== RoleName.ROOMAPPLICANT);
		});
		const membersResponse = await this.buildRoomMembersResponse(currentUser, members, roomAuthorizable);

		return membersResponse;
	}

	private async getRoomApplicantsResponse(
		currentUser: User,
		roomAuthorizable: RoomAuthorizable
	): Promise<RoomMemberResponse[]> {
		const userIds = roomAuthorizable.members.map((member) => member.userId);
		const users = (await this.userService.getUserEntitiesWithRoles(userIds)).filter((user) => !user.deletedAt);
		const applicants = users.filter((user) => {
			const member = roomAuthorizable.members.find((member) => member.userId === user.id);
			return member?.roles.some((role) => role.name === RoleName.ROOMAPPLICANT);
		});
		const applicantsResponse = await this.buildRoomMembersResponse(currentUser, applicants, roomAuthorizable);

		return applicantsResponse;
	}

	private checkUserIsExternalPerson(user: UserDo): void {
		if (!user.roles.find((role) => role.name === RoleName.EXTERNALPERSON)) {
			throw new BadRequestException('User is not an external person');
		}
	}

	private checkUserNotAlreadyMemberOfRoom(userId: EntityId, roomAuthorizable: RoomAuthorizable): void {
		const isAlreadyMember = roomAuthorizable.members.some((member) => member.userId === userId);
		if (isAlreadyMember) {
			throw new BadRequestException('User is already a member of the room');
		}
	}

	private async buildRoomMembersResponse(
		currentUser: User,
		users: User[],
		roomAuthorizable: RoomAuthorizable
	): Promise<RoomMemberResponse[]> {
		const roomMemberAuthorizables = await this.getRoomMemberAuthorizables(roomAuthorizable);
		const membersResponse = users.map((user) => {
			const member = roomAuthorizable.members.find((item) => item.userId === user.id);
			if (!member) {
				/* istanbul ignore next */
				throw new Error('User not found in room members');
			}

			const roomMemberAuthorizable = roomMemberAuthorizables.find(
				(authorizable) => authorizable.member.userId === user.id
			);
			if (!roomMemberAuthorizable) {
				/* istanbul ignore next */
				throw new Error('User not found in room member authorizables');
			}
			const allowedOperations = this.roomMemberRule.listAllowedOperations(currentUser, roomMemberAuthorizable);
			const schoolRoleNames = user.roles.getItems().map((role) => role.name);

			return new RoomMemberResponse({
				userId: member.userId,
				firstName: user.firstName,
				lastName: user.lastName,
				roomRoleName: member.roles[0].name ?? '',
				schoolRoleNames,
				schoolName: user.school.name ?? '',
				schoolId: user.school.id,
				allowedOperations,
			});
		});
		return membersResponse;
	}

	private handleAnonymization(
		membersResponse: RoomMemberResponse[],
		currentUserSchoolId: EntityId
	): RoomMemberResponse[] {
		const redactedMembersResponse = membersResponse.map((member) => {
			const isRoomOwner = member.roomRoleName === RoleName.ROOMOWNER;
			const isFromSameSchool = member.schoolId === currentUserSchoolId;
			const shouldBeAnonymized = !isRoomOwner && !isFromSameSchool;
			return {
				...member,
				firstName: shouldBeAnonymized ? '---' : member.firstName,
				lastName: shouldBeAnonymized ? '---' : member.lastName,
			};
		});
		return redactedMembersResponse;
	}

	private preventChangingOwnersRole(
		roomAuthorizable: RoomAuthorizable,
		userIdsToChange: EntityId[],
		currentUserId: EntityId
	): void {
		const owner = roomAuthorizable.members.find((member) =>
			member.roles.some((role) => role.name === RoleName.ROOMOWNER)
		);
		if (owner && userIdsToChange.includes(owner.userId)) {
			throw new CantChangeOwnersRoleLoggableException({ roomId: roomAuthorizable.roomId, currentUserId });
		}
	}

	private async checkRoomRolesForExternalPersons(userIdsToChange: EntityId[], roleName: RoomRole): Promise<void> {
		const userPromises = userIdsToChange.map((userId) => this.authorizationService.getUserWithPermissions(userId));
		let users: User[] = [];
		users = await Promise.all(userPromises);

		for (const user of users) {
			const isExternalPerson = user.roles.getItems().some((role) => role.name === RoleName.EXTERNALPERSON);
			const isValidRoleForExternalPerson = [RoleName.ROOMVIEWER, RoleName.ROOMEDITOR].includes(roleName);
			if (isExternalPerson && !isValidRoleForExternalPerson) {
				throw new CantAssignRoomRoleToExternalPersonLoggableException({
					memberUserId: user.id || 'unknown',
					roomRole: roleName,
				});
			}
		}
	}

	private getPermissions(userId: EntityId, roomAuthorizable: RoomAuthorizable): Permission[] {
		const permissions = roomAuthorizable.members
			.filter((member) => member.userId === userId)
			.flatMap((member) => member.roles)
			.flatMap((role) => role.permissions ?? []);

		return permissions;
	}

	private async checkAreAllUsersAccessible(
		currentUser: User,
		newUserIds: EntityId[],
		roomSchoolId: EntityId
	): Promise<void> {
		const newUsers = await this.userService.findByIds(newUserIds);
		if (newUsers.length !== newUserIds.length) {
			throw new NotFoundException('One or more user IDs are invalid');
		}

		const areAllAccessible = newUsers.every(
			(user) =>
				this.authorizationService.hasPermission(currentUser, user, {
					action: Action.read,
					requiredPermissions: [],
				}) && this.isFromRoomSchoolOrDiscoverable(user, roomSchoolId)
		);
		if (areAllAccessible === false) {
			throw new ForbiddenException();
		}
	}

	// Users of other schools than the room's school must have opted in to be found (discoverable).
	// This also applies when they share the school of the current user, e.g. a room admin who is a guest in the room's school.
	private isFromRoomSchoolOrDiscoverable(user: UserDo, roomSchoolId: EntityId): boolean {
		const isFromRoomSchool = user.schoolId === roomSchoolId;
		const isDiscoverable = user.discoverable === true;

		return isFromRoomSchool || isDiscoverable;
	}

	private async getUserByEmail(email: string): Promise<UserDo & { id: EntityId }> {
		const [existingAccounts, totalNumberOfFoundAccounts] = await this.accountService.searchByUsernameExactMatch(email);
		if (existingAccounts.length === 0 || existingAccounts[0].userId === undefined) {
			throw new NotFoundException('No user found with the provided email');
		}
		if (totalNumberOfFoundAccounts > 1) {
			throw new InternalServerErrorException('Invalid data found');
		}
		const { userId } = existingAccounts[0];
		const existingUser = await this.userService.findById(userId);
		return { ...existingUser, id: userId };
	}

	private async getRoomMemberAuthorizable(
		roomAuthorizable: RoomAuthorizable,
		targetUserId: EntityId
	): Promise<RoomMemberAuthorizable> {
		const roomMemberAuthorizables = await this.getRoomMemberAuthorizables(roomAuthorizable);
		const roomMemberAuthorizable = roomMemberAuthorizables.find(
			(authorizable) => authorizable.member.userId === targetUserId
		);

		if (!roomMemberAuthorizable) {
			throw new ForbiddenException();
		}
		return roomMemberAuthorizable;
	}

	private async getRoomMemberAuthorizables(roomAuthorizable: RoomAuthorizable): Promise<RoomMemberAuthorizable[]> {
		const roomMembers = await this.roomMembershipService.getRoomMembers(roomAuthorizable.roomId);
		const roomMemberAuthorizables = roomMembers.map(
			(roomMember) => new RoomMemberAuthorizable(roomAuthorizable, roomMember)
		);
		return roomMemberAuthorizables;
	}
}
