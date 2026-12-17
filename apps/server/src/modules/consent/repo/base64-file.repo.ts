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

	/**
	 * Checks the file without loading its (large) content: a data url with content after the comma, or plain base64.
	 * The regex also excludes null, missing and empty data and a data url without content.
	 */
	public async hasData(id: EntityId): Promise<boolean> {
		const count = await this._em.count(this.entityName, {
			id,
			data: /^data:[^,]*;base64,[A-Za-z0-9+/]|^(?!data:)[A-Za-z0-9+/]/,
		});

		return count > 0;
	}
}
