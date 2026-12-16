import { EntityName } from '@mikro-orm/core';
import { Injectable } from '@nestjs/common';
import { EntityId } from '@shared/domain/types';
import { BaseRepo } from '@shared/repo/base.repo';
import { Base64FileEntity } from '../entity';

@Injectable()
export class Base64FileRepo extends BaseRepo<Base64FileEntity> {
	get entityName(): EntityName<Base64FileEntity> {
		return Base64FileEntity;
	}

	public async findFileById(id: EntityId): Promise<Base64FileEntity | null> {
		const file = await this._em.findOne(this.entityName, id);

		return file;
	}

	/** checks the file without loading its (large) content */
	public async hasData(id: EntityId): Promise<boolean> {
		const count = await this._em.count(this.entityName, { id, data: { $exists: true, $ne: '' } });

		return count > 0;
	}
}
