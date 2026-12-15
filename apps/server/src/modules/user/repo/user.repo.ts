import { EntityName, ObjectId } from '@mikro-orm/mongodb';
import type { Role } from '@modules/role/repo';
import type { SchoolEntity } from '@modules/school/repo';
import { Injectable } from '@nestjs/common';
import type { IFindOptions } from '@shared/domain/interface';
import type { Counted, EntityId } from '@shared/domain/types';
import { BaseRepo } from '@shared/repo/base.repo';
import type { UserName } from '../domain';
import { UserScope } from './scope/user.scope';
import { User } from './user.entity';

@Injectable()
export class UserMikroOrmRepo extends BaseRepo<User> {
	get entityName(): EntityName<User> {
		return User;
	}

	public async findById(id: EntityId, populate = false): Promise<User> {
		const user = await super.findById(id);

		if (populate) {
			await this._em.populate(user, ['roles', 'school.systems', 'school.currentYear']);
			await this.populateRoles(user.roles.getItems());
		}

		return user;
	}

	public async findByIds(ids: EntityId[], populate = false): Promise<User[]> {
		const users = await this._em.find(User, { id: { $in: ids } });

		if (populate) {
			await this._em.populate(users, ['roles', 'school.id', 'school.name', 'school.systems', 'school.currentYear']);
			for (const user of users) {
				await this.populateRoles(user.roles.getItems());
			}
		}

		return users;
	}

	public async findByIdOrNull(id: EntityId, populate = false): Promise<User | null> {
		const user: User | null = await this._em.findOne(User, { id });

		if (!user) {
			return null;
		}

		if (populate) {
			await this._em.populate(user, ['roles', 'school.systems', 'school.currentYear']);
			await this.populateRoles(user.roles.getItems());
		}

		return user;
	}

	public async findByExternalIdOrFail(externalId: string, systemId: string): Promise<User> {
		const [users] = await this._em.findAndCount(User, { externalId }, { populate: ['school.systems'] });
		const resultUser = users.find((user) => {
			const { systems } = user.school;
			return systems && systems.getItems().find((system) => system.id === systemId);
		});
		return resultUser ?? Promise.reject(new Error('User not found for given system'));
	}

	public async findForImportUser(
		school: SchoolEntity,
		userName?: UserName,
		options?: IFindOptions<User>
	): Promise<Counted<User[]>> {
		const { pagination, order } = options || {};
		const { id: schoolId } = school;
		if (!ObjectId.isValid(schoolId)) throw new Error('invalid school id');

		const allowedMaxLength = 100;
		const scope: UserScope = new UserScope().bySchoolId(schoolId).byName(userName, allowedMaxLength).withDeleted(false);

		const countedUsers = await this._em.findAndCount(User, scope.query, {
			offset: pagination?.skip,
			limit: pagination?.limit,
			orderBy: order,
			populate: ['roles'],
		});

		return countedUsers;
	}

	public findByEmail(email: string): Promise<User[]> {
		// find mail case-insensitive by regex
		const promise: Promise<User[]> = this._em.find(User, {
			email: new RegExp(`^${email.replace(/\W/g, '\\$&')}$`, 'i'),
		});
		return promise;
	}

	public async deleteUser(userId: EntityId): Promise<number> {
		const deletedUserNumber = await this._em.nativeDelete(User, {
			id: userId,
		});

		return deletedUserNumber;
	}

	public async flagAsDeleted(userId: EntityId, deletedDate?: Date): Promise<void> {
		const deletedAt = deletedDate ?? new Date();
		await this._em.nativeUpdate(this.entityName, { id: userId }, { deletedAt });
	}

	public async getParentEmailsFromUser(userId: EntityId): Promise<string[]> {
		const user: User | null = await this._em.findOne(User, { id: userId });
		let parentsEmails: string[] = [];
		if (user !== null) {
			parentsEmails = user.parents?.map((parent) => parent.email) ?? [];
		}

		return parentsEmails;
	}

	private async populateRoles(roles: Role[]): Promise<void> {
		for (let i = 0; i < roles.length; i += 1) {
			const role = roles[i];
			if (!role.roles.isInitialized(true)) {
				await this._em.populate(role, ['roles']);

				await this.populateRoles(role.roles.getItems());
			}
		}
	}

	public saveWithoutFlush(user: User): void {
		this._em.persist(user);
	}

	public async flush(): Promise<void> {
		await this._em.flush();
	}

	public async findUserBySchoolAndName(schoolId: EntityId, firstName: string, lastName: string): Promise<User[]> {
		const users: User[] = await this._em.find(User, { school: schoolId, firstName, lastName });

		return users;
	}

	public async findByExternalIds(externalIds: EntityId[]): Promise<EntityId[]> {
		const foundUsers = await this._em.find(
			User,
			{ externalId: { $in: externalIds } },
			{ fields: ['id', 'externalId'] }
		);

		const userIds = foundUsers.map(({ id }) => id);

		return userIds;
	}

	public async updateAllUserByLastSyncedAt(userIds: string[]): Promise<void> {
		await this._em.nativeUpdate(
			User,
			{
				id: { $in: userIds },
			},
			{ lastSyncedAt: new Date() }
		);
	}

	public async findUnsynchronizedUserIds(dateOfLastSyncToBeLookedFrom: Date): Promise<string[]> {
		const foundUsers = await this._em.find(User, {
			lastSyncedAt: {
				$lte: dateOfLastSyncToBeLookedFrom,
			},
		});

		return foundUsers.map((user) => user.id);
	}

	public async getOrSetRegistrationHash(user: User, candidate: string): Promise<string | null> {
		const document = await this._em.getCollection(User).findOneAndUpdate(
			{ _id: user._id, email: user.email, schoolId: new ObjectId(user.school.id) },
			[
				{
					$set: {
						importHash: {
							$cond: [{ $eq: [{ $ifNull: ['$importHash', ''] }, ''] }, candidate, '$importHash'],
						},
					},
				},
			],
			{ returnDocument: 'after', projection: { importHash: 1 } }
		);

		return document?.importHash ?? null;
	}

	public async markRegistrationMailSent(userId: EntityId): Promise<void> {
		await this._em.getCollection(User).updateOne({ _id: new ObjectId(userId) }, [
			{
				$set: {
					preferences: { $mergeObjects: ['$preferences', { registrationMailSend: true }] },
					updatedAt: new Date(),
				},
			},
		]);
	}

	public async updateUserPreferences(userId: EntityId, preferences: Record<string, unknown>): Promise<void> {
		const update: Record<string, unknown> = {};
		for (const [key, value] of Object.entries(preferences)) {
			update[`preferences.${key}`] = value;
		}
		await this._em.nativeUpdate(User, { id: userId }, update);
	}

	public async updateDiscoverable(userId: EntityId, discoverable: boolean): Promise<void> {
		await this._em.nativeUpdate(User, { id: userId }, { discoverable });
	}
}
