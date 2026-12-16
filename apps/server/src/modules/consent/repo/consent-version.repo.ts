import { EntityName, FilterQuery } from '@mikro-orm/core';
import { ObjectId } from '@mikro-orm/mongodb';
import { Injectable } from '@nestjs/common';
import { SortOrder } from '@shared/domain/interface';
import { EntityId } from '@shared/domain/types';
import { BaseRepo } from '@shared/repo/base.repo';
import { ConsentType } from '../domain/types';
import { ConsentVersionEntity } from '../entity';

@Injectable()
export class ConsentVersionRepo extends BaseRepo<ConsentVersionEntity> {
	get entityName(): EntityName<ConsentVersionEntity> {
		return ConsentVersionEntity;
	}

	public async findVersionById(id: EntityId): Promise<ConsentVersionEntity | null> {
		const version = await this._em.findOne(this.entityName, id);

		return version;
	}

	public async findLatestBySchool(consentType: ConsentType, schoolId: EntityId): Promise<ConsentVersionEntity | null> {
		const version = await this.findLatest(consentType, new ObjectId(schoolId));

		return version;
	}

	public async findLatestInstanceWide(consentType: ConsentType): Promise<ConsentVersionEntity | null> {
		// same filter as the legacy service: instance-wide versions are stored without a school id
		const version = await this.findLatest(consentType, { $exists: false });

		return version;
	}

	private async findLatest(
		consentType: ConsentType,
		schoolFilter: ObjectId | { $exists: false }
	): Promise<ConsentVersionEntity | null> {
		const where: FilterQuery<ConsentVersionEntity> = {
			// the legacy service queries consentTypes: [type], which mongo matches exactly,
			// so versions with several types are not used for the consent documents
			consentTypes: { $eq: [consentType] },
			_schoolId: schoolFilter,
		};
		const version = await this._em.findOne(this.entityName, where, { orderBy: { publishedAt: SortOrder.desc } });

		return version;
	}
}
