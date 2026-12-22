import { EntityManager } from '@mikro-orm/mongodb';
import { Injectable } from '@nestjs/common';
import { SchoolMaterialTransferRequestEntity } from './entity/school-material-transfer-request.entity';

@Injectable()
export class SchoolMaterialTransferRequestRepo {
	constructor(private readonly em: EntityManager) {}

	public async create(entity: SchoolMaterialTransferRequestEntity): Promise<SchoolMaterialTransferRequestEntity> {
		this.em.persist(entity);
		await this.em.flush();
		return entity;
	}
}
