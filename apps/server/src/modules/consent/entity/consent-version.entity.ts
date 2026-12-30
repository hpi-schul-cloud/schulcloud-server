import { Entity, Index, Property } from '@mikro-orm/decorators/legacy';
import { ObjectId } from '@mikro-orm/mongodb';
import { BaseEntityWithTimestamps } from '@shared/domain/entity';
import { EntityId } from '@shared/domain/types';
import { ConsentType } from '../domain/types';

export interface ConsentVersionEntityProps {
	consentTypes: ConsentType[];
	title: string;
	publishedAt: Date;
	consentText?: string;
	consentDataId?: EntityId;
	schoolId?: EntityId;
}

@Entity({ tableName: 'consentversions' })
@Index({ properties: ['_schoolId', 'consentTypes', 'publishedAt'] })
export class ConsentVersionEntity extends BaseEntityWithTimestamps {
	@Property()
	consentTypes: ConsentType[];

	@Property()
	title: string;

	@Property({ type: Date })
	publishedAt: Date;

	@Property({ nullable: true })
	consentText?: string;

	@Property({ fieldName: 'consentDataId', nullable: true })
	_consentDataId?: ObjectId;

	get consentDataId(): EntityId | undefined {
		return this._consentDataId?.toHexString();
	}

	@Property({ fieldName: 'schoolId', nullable: true })
	_schoolId?: ObjectId;

	get schoolId(): EntityId | undefined {
		return this._schoolId?.toHexString();
	}

	constructor(props: ConsentVersionEntityProps) {
		super();
		this.consentTypes = props.consentTypes;
		this.title = props.title;
		this.publishedAt = props.publishedAt;
		this.consentText = props.consentText;
		if (props.consentDataId !== undefined) {
			this._consentDataId = new ObjectId(props.consentDataId);
		}
		if (props.schoolId !== undefined) {
			this._schoolId = new ObjectId(props.schoolId);
		}
	}
}
