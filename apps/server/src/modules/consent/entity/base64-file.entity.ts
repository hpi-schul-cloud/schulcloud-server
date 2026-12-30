import { Entity, Property } from '@mikro-orm/decorators/legacy';
import { ObjectId } from '@mikro-orm/mongodb';
import { BaseEntityWithTimestamps } from '@shared/domain/entity';
import { EntityId } from '@shared/domain/types';

export interface Base64FileEntityProps {
	data: string;
	filename: string;
	filetype?: string;
	schoolId?: EntityId;
}

@Entity({ tableName: 'base64files' })
export class Base64FileEntity extends BaseEntityWithTimestamps {
	@Property()
	data: string;

	@Property()
	filename: string;

	@Property({ nullable: true })
	filetype?: string;

	@Property({ fieldName: 'schoolId', nullable: true })
	_schoolId?: ObjectId;

	get schoolId(): EntityId | undefined {
		return this._schoolId?.toHexString();
	}

	constructor(props: Base64FileEntityProps) {
		super();
		this.data = props.data;
		this.filename = props.filename;
		this.filetype = props.filetype;
		if (props.schoolId !== undefined) {
			this._schoolId = new ObjectId(props.schoolId);
		}
	}
}
