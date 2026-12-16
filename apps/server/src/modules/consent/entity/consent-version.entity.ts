import { Entity, Property } from '@mikro-orm/core';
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

/**
 * Read-only mapping of the collection that is owned by the legacy feathers service (src/services/consent).
 * No indexes are declared here, they are created by the mongoose model.
 * The ids are raw ObjectIds (no ObjectIdType), so queries for a missing school id are not converted into an id.
 */
@Entity({ tableName: 'consentversions' })
export class ConsentVersionEntity extends BaseEntityWithTimestamps {
	@Property()
	consentTypes: ConsentType[];

	@Property()
	title: string;

	@Property({ type: Date })
	publishedAt: Date;

	@Property({ nullable: true })
	consentText?: string;

	/** id of the base64file with the document, versions without a document only have a text */
	@Property({ fieldName: 'consentDataId', nullable: true })
	_consentDataId?: ObjectId;

	get consentDataId(): EntityId | undefined {
		return this._consentDataId?.toHexString();
	}

	/** instance-wide versions have no school id */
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
