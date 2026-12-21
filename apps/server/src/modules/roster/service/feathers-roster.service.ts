import { CourseService } from '@modules/course';
import { CourseEntity } from '@modules/course/repo';
import { Pseudonym } from '@modules/pseudonym/repo';
import { PseudonymService } from '@modules/pseudonym/service';
import { RoleName } from '@modules/role';
import { Room, RoomService } from '@modules/room';
import { RoomAuthorizable, RoomMembershipService } from '@modules/room-membership';
import { ToolContextType } from '@modules/tool/common/enum';
import { ContextExternalTool } from '@modules/tool/context-external-tool/domain';
import { ContextExternalToolType } from '@modules/tool/context-external-tool/repo/mikro-orm';
import { ContextExternalToolService } from '@modules/tool/context-external-tool/service';
import { ExternalTool } from '@modules/tool/external-tool/domain';
import { ExternalToolService } from '@modules/tool/external-tool/service';
import { SchoolExternalTool } from '@modules/tool/school-external-tool/domain';
import { SchoolExternalToolService } from '@modules/tool/school-external-tool/service';
import { UserDo, UserService } from '@modules/user';
import { Inject, Injectable, UnprocessableEntityException } from '@nestjs/common';
import { NotFoundLoggableException } from '@shared/common/loggable-exception';
import { RoleReference } from '@shared/domain/domainobject';
import { EntityId } from '@shared/domain/types';
import {
	AnyBoardNode,
	BoardExternalReferenceType,
	BoardNodeService,
	ColumnBoard,
	ColumnBoardService,
	ExternalToolElement,
	isColumnBoard,
} from '@modules/board';
import { ROSTER_PUBLIC_API_CONFIG_TOKEN, RosterPublicApiConfig } from '../roster.config';
import { Permission } from '@shared/domain/interface';

interface UserMetadata {
	data: {
		user_id: string;
		username: string;
		type: string;
	};
}

interface UserGroups {
	data: {
		groups: UserGroup[];
	};
}

interface UserGroup {
	group_id: string;
	name: string;
	student_count: number;
}

interface UserData {
	user_id: string;
	username: string;
}

interface Group {
	data: {
		students: UserData[];
		teachers: UserData[];
	};
}

type RoomUserMappingType = 'roomRoles' | 'userRoles';

// keeps the $or descendant query of BoardNodeRepo.findByIds at a reasonable size
const BOARD_NODE_BATCH_SIZE = 500;

/**
 * Please do not use this service in any other nest modules.
 * This service will be called from feathers to get the roster data for ctl pseudonyms {@link ExternalToolPseudonymEntity}.
 * These data will be used e.g. by bettermarks to resolve and display the usernames.
 */
@Injectable() // Why Feathers in name?
export class FeathersRosterService {
	constructor(
		private readonly userService: UserService,
		private readonly pseudonymService: PseudonymService,
		private readonly courseService: CourseService,
		private readonly externalToolService: ExternalToolService,
		private readonly schoolExternalToolService: SchoolExternalToolService,
		private readonly contextExternalToolService: ContextExternalToolService,
		private readonly columnBoardService: ColumnBoardService,
		private readonly boardNodeService: BoardNodeService,
		private readonly roomService: RoomService,
		private readonly roomMembershipService: RoomMembershipService,
		@Inject(ROSTER_PUBLIC_API_CONFIG_TOKEN) private readonly config: RosterPublicApiConfig
	) {}

	public async getUsersMetadata(pseudonym: string): Promise<UserMetadata> {
		const loadedPseudonym = await this.getByPseudonym(pseudonym);
		const user = await this.userService.findById(loadedPseudonym.userId);

		const userMetadata: UserMetadata = {
			data: {
				user_id: user.id as string,
				username: this.pseudonymService.getIframeSubject(loadedPseudonym.pseudonym),
				type: this.getUserRole(user),
			},
		};

		return userMetadata;
	}

	public async getUserGroups(pseudonym: string, oauth2ClientId: string): Promise<UserGroups> {
		const pseudonymContext = await this.getByPseudonym(pseudonym);
		const { userId, toolId } = pseudonymContext;

		const user = await this.userService.findById(userId);

		const externalTool = await this.validateAndGetExternalTool(oauth2ClientId);
		if (externalTool.id !== toolId) {
			throw new UnprocessableEntityException(ExternalTool.name);
		}

		const coursesUserGroups = await this.getCoursesUserGroups(userId, user.schoolId, toolId);

		const roomsUserGroups = await this.getRoomsUserGroups(userId, toolId);

		const groups = [...coursesUserGroups, ...roomsUserGroups];

		if (groups.length === 0) {
			throw new NotFoundLoggableException(ExternalTool.name, { 'config.clientId': oauth2ClientId });
		}

		const userGroups: UserGroups = {
			data: {
				groups,
			},
		};

		return userGroups;
	}

	public async getGroup(id: EntityId, oauth2ClientId: string): Promise<Group> {
		let group: Group;

		const roomExists = await this.roomService.roomExists(id);

		if (roomExists) {
			const room = await this.roomService.getSingleRoom(id);

			const roomMembers = await this.roomMembershipService.getRoomAuthorizable(room.id);
			const hasOwner = roomMembers.members.some((member) =>
				member.roles.some((role) => role.name === RoleName.ROOMOWNER)
			);
			if (!hasOwner) {
				throw new NotFoundLoggableException(RoomAuthorizable.name, { roomId: room.id });
			}

			const externalTool = await this.validateAndGetContextExternalTool(room, room.schoolId, oauth2ClientId);

			group = await this.getRoomGroup(roomMembers, externalTool);
		} else {
			const course: CourseEntity = await this.courseService.findById(id);
			const externalTool = await this.validateAndGetContextExternalTool(course, course.school.id, oauth2ClientId);
			group = await this.getCourseGroup(course, externalTool);
		}

		return group;
	}

	private async getCoursesUserGroups(userId: EntityId, schoolId: EntityId, toolId: string): Promise<UserGroup[]> {
		const schoolExternalTools = await this.schoolExternalToolService.findSchoolExternalTools(
			{
				schoolId,
				toolId,
				isDeactivated: false,
			},
			false
		);
		if (!schoolExternalTools || schoolExternalTools.length === 0) return [];

		const schoolExternalTool = schoolExternalTools[0];

		// Archived courses are included on purpose:
		// Bettermarks drops a user's assignments once the user is no longer in the group.
		const [courses] = await this.courseService.findAllByUserId(userId, schoolId, { onlyActiveCourses: false });
		const coursesUserGroups = (
			await Promise.all(
				courses.map(async (course) => {
					const isExternalToolReferenced = await this.isExternalToolReferenced(course, schoolExternalTool.id, userId);
					if (!isExternalToolReferenced) return undefined;

					const courseUserGroup: UserGroup = {
						group_id: course.id,
						name: course.name,
						student_count: course.students.length,
					};

					return courseUserGroup;
				})
			)
		).filter((group): group is UserGroup => group !== undefined);

		return coursesUserGroups;
	}

	private async getRoomsUserGroups(userId: EntityId, toolId: EntityId): Promise<UserGroup[]> {
		if (!this.config.featureColumnBoardExternalToolsEnabled) return [];

		const { rooms, roomAuthorizablesByRoomId } = await this.getRoomsForUser(userId);
		if (rooms.length === 0) return [];

		// get a list of school ids for the rooms, so we can fetch the school external tools for those schools
		const schoolIds = Array.from(new Set(rooms.map((room) => room.schoolId)));
		const schoolExternalToolBySchoolId = new Map<EntityId, EntityId>();

		await Promise.all(
			schoolIds.map(async (schoolId) => {
				const schoolExternalTools = await this.schoolExternalToolService.findSchoolExternalTools(
					{
						schoolId,
						toolId,
						isDeactivated: false,
					},
					false // TODO allow enrich data to sure the schoolExternalTool is up-to-date
				);

				if (schoolExternalTools.length > 0) {
					schoolExternalToolBySchoolId.set(schoolId, schoolExternalTools[0].id);
				}
			})
		);

		let eligibleRooms = rooms.filter((room) => schoolExternalToolBySchoolId.has(room.schoolId));
		if (eligibleRooms.length === 0) return [];

		const schoolExternalToolIds = Array.from(
			new Set(eligibleRooms.map((room) => schoolExternalToolBySchoolId.get(room.schoolId) as EntityId))
		);

		// for BOARD_ELEMENT context external tools, the contextRef points directly to the external tool element
		const contextExternalTools = await this.contextExternalToolService.findBySchoolToolIdsAndContextType(
			schoolExternalToolIds,
			ContextExternalToolType.BOARD_ELEMENT
		);
		const elementIds = Array.from(new Set(contextExternalTools.map((tool) => tool.contextRef.id)));
		if (elementIds.length === 0) return [];

		const eligibleRoomIds = new Set(eligibleRooms.map((room) => room.id));
		const boardsByRoomId = await this.findRoomBoardsContainingElements(elementIds, eligibleRoomIds);

		eligibleRooms = eligibleRooms.filter((room) => {
			const roomAuthorizable = roomAuthorizablesByRoomId.get(room.id);
			const boards = boardsByRoomId.get(room.id) ?? [];

			return boards.some((board) => this.hasBoardAccess(userId, roomAuthorizable, board));
		});

		if (eligibleRooms.length === 0) return [];

		const roomUserGroups = await this.roomUserGroups(eligibleRooms, roomAuthorizablesByRoomId);

		return roomUserGroups;
	}

	/**
	 * Resolves element ids to their root column boards (via the materialized path) and
	 * groups those boards by room. Only boards of the given rooms are returned.
	 * Everything is loaded by primary key with depth 0, so no board trees are loaded.
	 */
	private async findRoomBoardsContainingElements(
		elementIds: EntityId[],
		roomIds: Set<EntityId>
	): Promise<Map<EntityId, ColumnBoard[]>> {
		const boardsByRoomId = new Map<EntityId, ColumnBoard[]>();

		const elements = await this.findBoardNodesByIds(elementIds);
		const rootIds = Array.from(new Set(elements.map((element) => element.rootId)));
		if (rootIds.length === 0) return boardsByRoomId;

		const rootNodes = await this.findBoardNodesByIds(rootIds);

		for (const rootNode of rootNodes) {
			if (!isColumnBoard(rootNode)) continue;

			const { context } = rootNode;
			if (context.type !== BoardExternalReferenceType.Room || !roomIds.has(context.id)) continue;

			const roomBoards = boardsByRoomId.get(context.id) ?? [];
			roomBoards.push(rootNode);
			boardsByRoomId.set(context.id, roomBoards);
		}

		return boardsByRoomId;
	}

	private async findBoardNodesByIds(ids: EntityId[]): Promise<AnyBoardNode[]> {
		const batches: EntityId[][] = [];
		for (let i = 0; i < ids.length; i += BOARD_NODE_BATCH_SIZE) {
			batches.push(ids.slice(i, i + BOARD_NODE_BATCH_SIZE));
		}

		const results = await Promise.all(batches.map((batch) => this.boardNodeService.findByIds(batch, 0)));

		return results.flat();
	}

	/**
	 * Architecture exception: roster aggregation performs authorization here rather
	 * than in a use case, using already-loaded room memberships and boards to avoid
	 * per-board authorization queries.
	 *
	 * This duplicates room-to-board authorization rules owned by RoomBoardContext
	 * and BoardNodeAuthorizable.getUserPermissions. Keep this logic aligned with
	 * those rules until it can be replaced.
	 *
	 * TODO: Delegate to a shared, batch-capable authorization API owned by the
	 * room/board modules once available, preserving the bulk-loading behavior.
	 */
	private hasBoardAccess(
		userId: EntityId,
		roomAuthorizable: RoomAuthorizable | undefined,
		board: ColumnBoard
	): boolean {
		const member = roomAuthorizable?.members.find((roomMember) => roomMember.userId === userId);
		if (!member) return false;

		const permissions = new Set(member.roles.flatMap((role) => role.permissions ?? []));

		const isBoardAdmin = permissions.has(Permission.ROOM_ADD_MEMBERS) || permissions.has(Permission.ROOM_CHANGE_OWNER);
		const isEditor = isBoardAdmin || permissions.has(Permission.ROOM_EDIT_CONTENT);
		const isReader = permissions.has(Permission.ROOM_LIST_CONTENT);

		const canViewBoard = isEditor || isReader;
		const canEditBoard = isEditor;
		const hasBoardAccess = canEditBoard || (board.isVisible && canViewBoard);

		return hasBoardAccess;
	}

	private async getRoomsForUser(
		userId: EntityId
	): Promise<{ rooms: Room[]; roomAuthorizablesByRoomId: Map<EntityId, RoomAuthorizable> }> {
		const roomAuthorizables = (await this.roomMembershipService.getRoomAuthorizablesByUserId(userId)) ?? [];
		const roomAuthorizablesByRoomId = new Map<EntityId, RoomAuthorizable>(
			roomAuthorizables.map((roomAuthorizable) => [roomAuthorizable.roomId, roomAuthorizable])
		);
		if (roomAuthorizablesByRoomId.size === 0) return { rooms: [], roomAuthorizablesByRoomId: new Map() };

		const roomIds = Array.from(roomAuthorizablesByRoomId.keys());
		let rooms = await this.roomService.getRoomsByIds(roomIds);
		rooms = rooms.filter((room) => {
			const members = roomAuthorizablesByRoomId.get(room.id)?.members ?? [];
			const hasOwner = members.some((member) => member.roles.some((role) => role.name === RoleName.ROOMOWNER));
			return hasOwner;
		});

		const roomsAndAuthorizables = { rooms, roomAuthorizablesByRoomId };

		return roomsAndAuthorizables;
	}

	private async roomUserGroups(
		rooms: Room[],
		roomAuthorizablesByRoomId: Map<EntityId, RoomAuthorizable>
	): Promise<UserGroup[]> {
		const memberUserIds = new Set<EntityId>();
		for (const room of rooms) {
			roomAuthorizablesByRoomId.get(room.id)?.members.forEach((member) => memberUserIds.add(member.userId));
		}

		const users = await this.userService.findByIds(Array.from(memberUserIds));

		const studentRoles = [RoleName.STUDENT, RoleName.COURSESTUDENT];
		const studentUserIds = new Set(
			users.filter((user) => user.roles.some((role) => studentRoles.includes(role.name))).map((user) => user.id)
		);

		const userGroups = rooms.map((room): UserGroup => {
			const members = roomAuthorizablesByRoomId.get(room.id)?.members ?? [];
			const studentCount = members.filter((member) => studentUserIds.has(member.userId)).length;

			return {
				group_id: room.id,
				name: room.name,
				student_count: studentCount,
			};
		});

		return userGroups;
	}

	private async getRoomGroup(roomMembers: RoomAuthorizable, externalTool: ExternalTool): Promise<Group> {
		const { students, teachers } = await this.mapRoomUsers(roomMembers, 'userRoles');

		const [studentPseudonyms, teacherPseudonyms] = await Promise.all([
			this.getAndPseudonyms(students, externalTool),
			this.getAndPseudonyms(teachers, externalTool),
		]);

		const group = {
			data: {
				students: studentPseudonyms.map((pseudonym: Pseudonym) => this.mapPseudonymToUserData(pseudonym)),
				teachers: teacherPseudonyms.map((pseudonym: Pseudonym) => this.mapPseudonymToUserData(pseudonym)),
			},
		};

		return group;
	}

	private async mapRoomUsers(
		roomMembers: RoomAuthorizable,
		mappingType: RoomUserMappingType
	): Promise<{ students: UserDo[]; teachers: UserDo[] }> {
		let students: UserDo[] = [];
		let teachers: UserDo[] = [];

		if (mappingType === 'roomRoles') {
			// this mapping is for now not used, but might change in the future
			/*
			const teacherRoomRoles = [RoleName.ROOMADMIN, RoleName.ROOMEDITOR, RoleName.ROOMOWNER];
			const studentRoomRoles = [RoleName.ROOMVIEWER];
			const teacherMembers = roomMembers.members.filter((member) =>
				member.roles.some((role) => teacherRoomRoles.includes(role.name))
			);
			const studentMembers = roomMembers.members.filter((member) =>
				member.roles.some((role) => studentRoomRoles.includes(role.name))
			);

			[students, teachers] = await Promise.all([
				Promise.all(studentMembers.map((user) => this.userService.findById(user.userId))),
				Promise.all(teacherMembers.map((user) => this.userService.findById(user.userId))),
			]);
			 */
		} else if (mappingType === 'userRoles') {
			const teacherRoles = [RoleName.TEACHER, RoleName.COURSETEACHER, RoleName.COURSESUBSTITUTIONTEACHER];
			const studentRoles = [RoleName.STUDENT, RoleName.COURSESTUDENT];
			const members = await Promise.all(roomMembers.members.map((member) => this.userService.findById(member.userId)));

			students = members.filter((user) => user.roles.some((role) => studentRoles.includes(role.name)));
			teachers = members.filter((user) => user.roles.some((role) => teacherRoles.includes(role.name)));
		}

		return { students, teachers };
	}

	private async getCourseGroup(course: CourseEntity, externalTool: ExternalTool): Promise<Group> {
		const [studentEntities, teacherEntities, substitutionTeacherEntities] = await Promise.all([
			course.students.loadItems(),
			course.teachers.loadItems(),
			course.substitutionTeachers.loadItems(),
		]);

		const [students, teachers, substitutionTeachers] = await Promise.all([
			Promise.all(studentEntities.map((user) => this.userService.findById(user.id))),
			Promise.all(teacherEntities.map((user) => this.userService.findById(user.id))),
			Promise.all(substitutionTeacherEntities.map((user) => this.userService.findById(user.id))),
		]);

		const [studentPseudonyms, teacherPseudonyms, substitutionTeacherPseudonyms] = await Promise.all([
			this.getAndPseudonyms(students, externalTool),
			this.getAndPseudonyms(teachers, externalTool),
			this.getAndPseudonyms(substitutionTeachers, externalTool),
		]);

		const allTeacherPseudonyms = teacherPseudonyms.concat(substitutionTeacherPseudonyms);

		const group = {
			data: {
				students: studentPseudonyms.map((pseudonym: Pseudonym) => this.mapPseudonymToUserData(pseudonym)),
				teachers: allTeacherPseudonyms.map((pseudonym: Pseudonym) => this.mapPseudonymToUserData(pseudonym)),
			},
		};

		return group;
	}

	private async getAndPseudonyms(users: UserDo[], externalTool: ExternalTool): Promise<Pseudonym[]> {
		const pseudonyms: Pseudonym[] = await Promise.all(
			users.map((user: UserDo) => this.pseudonymService.findOrCreatePseudonym(user, externalTool))
		);

		return pseudonyms;
	}

	private getUserRole(user: UserDo): string {
		const roleName = user.roles.some((role: RoleReference) => role.name === RoleName.TEACHER)
			? RoleName.TEACHER
			: RoleName.STUDENT;

		return roleName;
	}

	private async getByPseudonym(pseudonym: string): Promise<Pseudonym> {
		const loadedPseudonym = await this.pseudonymService.findOneByPseudonym(pseudonym);

		if (!loadedPseudonym) {
			throw new NotFoundLoggableException(Pseudonym.name, { pseudonym });
		}

		return loadedPseudonym;
	}

	private async isExternalToolReferenced(
		context: CourseEntity | Room,
		schoolExternalToolId: EntityId,
		userId?: EntityId
	): Promise<boolean> {
		if (context instanceof CourseEntity) {
			// directly attached to course
			const contextExternalTools: ContextExternalTool[] =
				await this.contextExternalToolService.findContextExternalTools({
					context: {
						id: context.id,
						type: ToolContextType.COURSE,
					},
					schoolToolRef: {
						schoolToolId: schoolExternalToolId,
					},
				});

			if (contextExternalTools.length > 0) {
				return true;
			}
		}

		if (this.config.featureColumnBoardExternalToolsEnabled) {
			// part of a Board which can be in a Course of Room
			const columnBoards: ColumnBoard[] = await this.columnBoardService.findByExternalReference({
				type: context instanceof CourseEntity ? BoardExternalReferenceType.Course : BoardExternalReferenceType.Room,
				id: context.id,
			});
			const accessibleBoards =
				context instanceof CourseEntity && userId !== undefined
					? this.getAccessibleCourseBoards(userId, context, columnBoards)
					: columnBoards;

			const isExternalToolReferencedInColumnBoard: boolean[] = await Promise.all(
				accessibleBoards.map((columnBoard: ColumnBoard): Promise<boolean> =>
					this.isExternalToolReferencedInColumnBoard(columnBoard, schoolExternalToolId)
				)
			);

			if (isExternalToolReferencedInColumnBoard.some(Boolean)) {
				return true;
			}
		}

		return false;
	}

	/**
	 * Architecture exception: uses course membership to avoid per-board authorization
	 * queries. Keep aligned with CourseBoardContext, BoardNodeAuthorizable.getUserPermissions
	 * and BoardNodeRule's findBoard operation.
	 *
	 * TODO: Replace with a shared, batch-capable authorization API owned by the board module.
	 */
	private getAccessibleCourseBoards(userId: EntityId, course: CourseEntity, boards: ColumnBoard[]): ColumnBoard[] {
		const teacherIds = course.getTeacherIds();
		if (teacherIds.length === 0) return [];

		const isEditor = teacherIds.includes(userId) || course.getSubstitutionTeacherIds().includes(userId);
		const isReader = course.getStudentIds().includes(userId);

		return boards.filter((board) => isEditor || (isReader && board.isVisible));
	}

	private async isExternalToolReferencedInColumnBoard(
		columnBoard: ColumnBoard,
		schoolExternalToolId: EntityId
	): Promise<boolean> {
		const elements = columnBoard.getChildrenOfType(ExternalToolElement);

		const hasRequestedTool = await Promise.all(
			elements.map(async (element: ExternalToolElement): Promise<boolean> => {
				if (!element.contextExternalToolId) {
					return false;
				}

				const contextExternalTool = await this.contextExternalToolService.findById(element.contextExternalToolId);

				const isRequestedTool = contextExternalTool?.schoolToolRef.schoolToolId === schoolExternalToolId;

				return isRequestedTool;
			})
		);

		const hasTool = hasRequestedTool.some(Boolean);

		return hasTool;
	}

	private async validateAndGetExternalTool(oauth2ClientId: string): Promise<ExternalTool> {
		const externalTool = await this.externalToolService.findExternalToolByOAuth2ConfigClientId(oauth2ClientId);

		if (!externalTool || !externalTool.id || externalTool.isDeactivated) {
			throw new NotFoundLoggableException(ExternalTool.name, { 'config.clientId': oauth2ClientId });
		}

		return externalTool;
	}

	private async validateAndGetSchoolExternalTool(schoolId: EntityId, toolId: string): Promise<SchoolExternalTool> {
		const schoolExternalTools = await this.schoolExternalToolService.findSchoolExternalTools({
			schoolId,
			toolId,
			isDeactivated: false,
		});

		if (schoolExternalTools.length === 0) {
			throw new NotFoundLoggableException(SchoolExternalTool.name, { toolId });
		}

		return schoolExternalTools[0];
	}

	private async validateAndGetContextExternalTool(
		context: CourseEntity | Room,
		schoolId: EntityId,
		oauth2ClientId: string
	): Promise<ExternalTool> {
		const externalTool = await this.validateAndGetExternalTool(oauth2ClientId);
		const schoolExternalTool = await this.validateAndGetSchoolExternalTool(schoolId, externalTool.id);
		const isExternalToolReferenced = await this.isExternalToolReferenced(context, schoolExternalTool.id);

		if (!isExternalToolReferenced) {
			throw new NotFoundLoggableException(ContextExternalTool.name, { contextId: context.id });
		}

		return externalTool;
	}

	private mapPseudonymToUserData(pseudonym: Pseudonym): UserData {
		const userData: UserData = {
			user_id: pseudonym.pseudonym,
			username: this.pseudonymService.getIframeSubject(pseudonym.pseudonym),
		};

		return userData;
	}
}
