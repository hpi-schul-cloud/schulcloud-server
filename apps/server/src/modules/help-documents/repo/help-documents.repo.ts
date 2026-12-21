import { EntityName } from '@mikro-orm/core';
import { Injectable } from '@nestjs/common';
import { BaseRepo } from '@shared/repo/base.repo';
import { HelpDocumentEntity } from '../entity';

@Injectable()
export class HelpDocumentsRepo extends BaseRepo<HelpDocumentEntity> {
	get entityName(): EntityName<HelpDocumentEntity> {
		return HelpDocumentEntity;
	}

	public async findByTheme(theme: string): Promise<HelpDocumentEntity | null> {
		const helpDocument = await this._em.findOne(this.entityName, { theme });

		return helpDocument;
	}
}
