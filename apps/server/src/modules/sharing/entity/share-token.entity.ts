import { Entity, Enum, Index, Property } from '@mikro-orm/decorators/legacy';
import { ObjectId } from '@mikro-orm/mongodb';
import { BaseEntityWithTimestamps } from '@shared/domain/entity/base.entity';
import { EntityId } from '@shared/domain/types/entity-id';
import { ShareTokenContextType, ShareTokenParentType, ShareTokenString } from '../domainobject/share-token.do';

export interface ShareTokenProperties {
	token: ShareTokenString;
	parentType: ShareTokenParentType;
	parentId: EntityId | ObjectId;
	contextType?: ShareTokenContextType;
	contextId?: EntityId | ObjectId;
	expiresAt?: Date;
}

@Entity({ tableName: 'sharetokens' })
export class ShareToken extends BaseEntityWithTimestamps {
	@Property()
	token: ShareTokenString;

	@Enum({ type: 'string', runtimeType: 'string' })
	parentType: ShareTokenParentType;

	@Property({ fieldName: 'parent' })
	_parentId: ObjectId;

	get parentId(): EntityId {
		return this._parentId.toHexString();
	}

	@Enum({ type: 'string', runtimeType: 'string', nullable: true })
	contextType?: ShareTokenContextType;

	@Property({ fieldName: 'context', nullable: true })
	_contextId?: ObjectId;

	get contextId(): EntityId | undefined {
		return this._contextId?.toHexString();
	}

	@Index({ options: { expireAfterSeconds: 0 } })
	@Property({ nullable: true })
	expiresAt?: Date;

	constructor(props: ShareTokenProperties) {
		super();
		this.token = props.token;
		this.parentType = props.parentType;
		this._parentId = new ObjectId(props.parentId);
		this.contextType = props.contextType;
		if (props.contextId !== undefined) {
			this._contextId = new ObjectId(props.contextId);
		}
		this.expiresAt = props.expiresAt;
	}
}
