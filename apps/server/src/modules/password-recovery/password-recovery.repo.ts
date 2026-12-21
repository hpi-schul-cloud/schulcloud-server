import { EntityManager } from '@mikro-orm/mongodb';
import { Injectable } from '@nestjs/common';

const PASSWORD_RECOVERY_COLLECTION = 'passwordrecoveries';

// TODO(SVSDEV-766): replace this raw collection access with a registered MikroORM entity and repository.
// Direct access currently preserves the legacy Feathers document shape, and findOneAndUpdate keeps token
// consumption atomic so a recovery token cannot be used twice. Keep those guarantees when migrating.
export type PasswordRecoveryRecord = {
	_id?: unknown;
	account: string;
	token: string;
	changed: boolean;
	createdAt: Date;
	updatedAt: Date;
};

@Injectable()
export class PasswordRecoveryRepo {
	constructor(private readonly em: EntityManager) {}

	public findByToken(token: string): Promise<PasswordRecoveryRecord | null> {
		return this.em.getCollection<PasswordRecoveryRecord>(PASSWORD_RECOVERY_COLLECTION).findOne({ token });
	}

	public async create(accountId: string, token: string, now: Date): Promise<void> {
		await this.em.getCollection<PasswordRecoveryRecord>(PASSWORD_RECOVERY_COLLECTION).insertOne({
			account: accountId,
			token,
			changed: false,
			createdAt: now,
			updatedAt: now,
		});
	}

	public async invalidateUnusedForAccount(accountId: string, keepToken: string, now: Date): Promise<void> {
		await this.em
			.getCollection<PasswordRecoveryRecord>(PASSWORD_RECOVERY_COLLECTION)
			.updateMany(
				{ account: accountId, token: { $ne: keepToken }, changed: false },
				{ $set: { changed: true, updatedAt: now } }
			);
	}

	public async consumeIfUsable(
		token: string,
		oldestValidDate: Date,
		now: Date
	): Promise<PasswordRecoveryRecord | null> {
		const result = await this.em
			.getCollection<PasswordRecoveryRecord>(PASSWORD_RECOVERY_COLLECTION)
			.findOneAndUpdate(
				{ token, changed: false, createdAt: { $gte: oldestValidDate, $lte: now } },
				{ $set: { changed: true, updatedAt: now } },
				{ returnDocument: 'before' }
			);
		return result ?? null;
	}
}
