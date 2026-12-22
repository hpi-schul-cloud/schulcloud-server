import { EntityData, EntityDictionary, EntityName, FilterQuery, QueryOrder } from '@mikro-orm/core';
import { ObjectId } from '@mikro-orm/mongodb';
import { Injectable } from '@nestjs/common';
import { StringValidator } from '@shared/common/validator';
import { Page } from '@shared/domain/domainobject';
import { IFindOptions } from '@shared/domain/interface';
import { EntityId } from '@shared/domain/types';
import { BaseDomainObjectRepo } from '@shared/repo/base-domain-object.repo';
import { MongoPatterns } from '@shared/repo/mongo.patterns';
import { Group, GroupAggregateScope, GroupFilter, GroupTypes } from '../domain';
import { GroupEntity, GroupEntityTypes } from '../entity';
import { GroupDomainMapper, GroupTypesToGroupEntityTypesMapping } from './group-domain.mapper';
import { GroupScope } from './group.scope';

export interface FormerRoomGroup {
	groupId: EntityId;
	schoolId?: EntityId;
	schoolName?: string;
}

export interface GroupMembershipReference {
	id: EntityId;
	externalId?: string;
}

@Injectable()
export class GroupRepo extends BaseDomainObjectRepo<Group, GroupEntity> {
	protected get entityName(): EntityName<GroupEntity> {
		return GroupEntity;
	}

	protected mapDOToEntityProperties(entityDO: Group): EntityData<GroupEntity> {
		const entityProps: EntityData<GroupEntity> = GroupDomainMapper.mapDoToEntityData(entityDO, this.em);

		return entityProps;
	}

	public async findGroupById(id: EntityId): Promise<Group | null> {
		const entity: GroupEntity | null = await this.em.findOne(GroupEntity, { id });

		if (!entity) {
			return null;
		}

		const domainObject: Group = GroupDomainMapper.mapEntityToDo(entity);

		return domainObject;
	}

	public async findByExternalSource(externalId: string, systemId: EntityId): Promise<Group | null> {
		const entity: GroupEntity | null = await this.em.findOne(GroupEntity, {
			externalSource: {
				externalId,
				system: new ObjectId(systemId),
			},
		});

		if (!entity) {
			return null;
		}

		const domainObject: Group = GroupDomainMapper.mapEntityToDo(entity);

		return domainObject;
	}

	public async findGroupsByFilter(
		filter: GroupFilter,
		options?: IFindOptions<Group>
	): Promise<{ domainObjects: Group[]; total: number }> {
		const scope: GroupScope = new GroupScope();
		scope.byUserId(filter.userId);
		scope.byUserIds(filter.userIds);
		scope.byOrganizationId(filter.schoolId);
		scope.bySystemId(filter.systemId);

		if (filter.groupTypes) {
			const groupEntityTypes = filter.groupTypes.map((type: GroupTypes) => GroupTypesToGroupEntityTypesMapping[type]);
			scope.byTypes(groupEntityTypes);
		}

		const escapedName = filter.nameQuery?.replace(MongoPatterns.REGEX_MONGO_LANGUAGE_PATTERN_WHITELIST, '').trim();
		if (StringValidator.isNotEmptyStringWhenTrimed(escapedName)) {
			scope.byNameQuery(escapedName);
		}

		const [entities, total] = await this.em.findAndCount(GroupEntity, scope.query, {
			offset: options?.pagination?.skip,
			limit: options?.pagination?.limit,
			orderBy: { name: QueryOrder.ASC },
		});

		const domainObjects: Group[] = entities.map((entity) => GroupDomainMapper.mapEntityToDo(entity));

		return { domainObjects, total };
	}

	public async findGroups(filter: GroupFilter, options?: IFindOptions<Group>): Promise<Page<Group>> {
		const { domainObjects, total } = await this.findGroupsByFilter(filter, options);
		const page: Page<Group> = new Page<Group>(domainObjects, total);

		return page;
	}

	public async findMembershipReferences(userId: EntityId, systemId: EntityId): Promise<GroupMembershipReference[]> {
		const groups = await this.aggregateGroups<{ _id: ObjectId; externalSource?: { externalId?: string } }>([
			{
				$match: {
					'users.user': new ObjectId(userId),
					'externalSource.system': new ObjectId(systemId),
				},
			},
			{ $project: { _id: 1, 'externalSource.externalId': 1 } },
		]);

		return groups.map((group) => {
			return { id: group._id.toHexString(), externalId: group.externalSource?.externalId };
		});
	}

	public async findByUsersAndRoomsSchoolId(
		schoolId: EntityId,
		types?: GroupTypes[],
		options?: IFindOptions<Group>
	): Promise<Page<Group>> {
		const scope: GroupAggregateScope = new GroupAggregateScope(options);
		scope.byType(types);
		scope.byUsersAndOrganizationsSchoolId(schoolId);

		const groups: Page<Group> = await this.findGroupsForScope(scope);

		return groups;
	}

	public async findGroupsForScope(scope: GroupAggregateScope): Promise<Page<Group>> {
		const [mongoEntities, countResult] = await Promise.all([
			this.aggregateGroups<EntityDictionary<GroupEntity>>(scope.buildDataPipeline()),
			this.aggregateGroups<{ count: number }>(scope.buildCountPipeline()),
		]);

		const total: number = countResult[0]?.count ?? 0;

		const entities: GroupEntity[] = mongoEntities.map((entity: EntityDictionary<GroupEntity>) =>
			this.em.map(GroupEntity, entity)
		);

		const domainObjects: Group[] = entities.map((entity) => GroupDomainMapper.mapEntityToDo(entity));

		const page: Page<Group> = new Page<Group>(domainObjects, total);

		return page;
	}

	private async aggregateGroups<T extends object>(pipeline: Record<string, unknown>[]): Promise<T[]> {
		return (await this.em.aggregate(GroupEntity, pipeline)) as T[];
	}

	public async removeUserReference(userId: EntityId): Promise<number> {
		const scope: GroupScope = new GroupScope();
		scope.byUserId(userId);

		const count = await this.em.nativeUpdate(GroupEntity, scope.query, {
			$pull: { users: { user: new ObjectId(userId) } },
		} as Partial<GroupEntity>);
		return count;
	}

	/**
	 * Moves the user from the members to the former users in the room groups of the given school,
	 * if the user holds one of the given roles there. Returns the number of updated groups.
	 */
	public async moveUserToFormerUsersOfRoomGroups(
		userId: EntityId,
		schoolId: EntityId,
		roleIds: EntityId[]
	): Promise<number> {
		const id = new ObjectId(userId);
		const scope: GroupScope = new GroupScope();
		scope.byUserId(userId);
		scope.addQuery({ type: GroupEntityTypes.ROOM, organization: schoolId });

		// The entities are not tracked, so a later flush cannot write the loaded users back over the update.
		const groups = await this.em.find(GroupEntity, scope.query, { disableIdentityMap: true });

		let count = 0;
		for (const group of groups) {
			const roleId = group.users.find((groupUser) => groupUser.user.id === userId)?.role.id;
			if (roleId && roleIds.includes(roleId)) {
				count += await this.em.nativeUpdate(GroupEntity, { id: group.id }, {
					$addToSet: { formerUsers: { user: id, role: new ObjectId(roleId) } },
					$pull: { users: { user: id } },
				} as Partial<GroupEntity>);
			}
		}

		return count;
	}

	public async findRoomGroupsByFormerUser(userId: EntityId): Promise<FormerRoomGroup[]> {
		const groups = await this.em.find(
			GroupEntity,
			{ type: GroupEntityTypes.ROOM, formerUsers: { user: new ObjectId(userId) } },
			{ populate: ['organization'], disableIdentityMap: true }
		);

		const formerRoomGroups = groups.map((group): FormerRoomGroup => {
			return { groupId: group.id, schoolId: group.organization?.id, schoolName: group.organization?.name };
		});

		return formerRoomGroups;
	}

	public async removeFormerUser(userId: EntityId, groupId?: EntityId): Promise<number> {
		const id = new ObjectId(userId);
		const query: FilterQuery<GroupEntity> = { formerUsers: { user: id } };
		if (groupId) {
			query.id = groupId;
		}

		const count = await this.em.nativeUpdate(GroupEntity, query, {
			$pull: { formerUsers: { user: id } },
		} as Partial<GroupEntity>);

		return count;
	}
}
