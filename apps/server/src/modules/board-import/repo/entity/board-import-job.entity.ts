import { Embedded, Entity, Enum, Index, Property } from '@mikro-orm/decorators/legacy';
import { ObjectId } from '@mikro-orm/mongodb';
import { BaseEntityWithTimestamps } from '@shared/domain/entity';
import { type EntityId } from '@shared/domain/types';
import { BoardImportJobLogReason, BoardImportJobStatus, type BoardPlan, BoardImportTargetType } from '../../domain';
import { BoardImportCheckpointEmbeddable } from './board-import-checkpoint.embeddable';

export interface BoardImportJobEntityProps {
	id?: EntityId;

	status: BoardImportJobStatus;

	userId: ObjectId;

	link?: string;

	content?: string;

	sourceType: string;

	targetType: BoardImportTargetType;

	targetId: ObjectId;

	expiresAt: Date;

	attempts: number;

	startedAt?: Date;

	endedAt?: Date;

	boardId?: ObjectId;

	failureReason?: BoardImportJobLogReason;

	isHidden?: boolean;

	plan?: BoardPlan;

	checkpoints?: BoardImportCheckpointEmbeddable[];
}

@Entity({ tableName: 'board-import-jobs' })
@Index({ properties: ['userId', 'status', 'createdAt'] })
export class BoardImportJobEntity extends BaseEntityWithTimestamps {
	@Index()
	@Enum(() => BoardImportJobStatus)
	status: BoardImportJobStatus;

	@Property()
	userId: ObjectId;

	@Property({ nullable: true })
	link?: string;

	// A find does not load the content. It can have some megabytes, and only the worker needs it.
	@Property({ nullable: true, lazy: true })
	content?: string;

	@Property()
	sourceType: string;

	@Enum(() => BoardImportTargetType)
	targetType: BoardImportTargetType;

	@Property()
	targetId: ObjectId;

	@Index({ options: { expireAfterSeconds: 0 } })
	@Property()
	expiresAt: Date;

	@Property()
	attempts: number;

	@Property({ nullable: true })
	startedAt?: Date;

	@Property({ nullable: true })
	endedAt?: Date;

	@Property({ nullable: true })
	boardId?: ObjectId;

	@Enum({ items: () => BoardImportJobLogReason, nullable: true })
	failureReason?: BoardImportJobLogReason;

	@Property({ nullable: true })
	isHidden?: boolean;

	@Property({ type: 'json', nullable: true })
	plan?: BoardPlan;

	@Embedded(() => BoardImportCheckpointEmbeddable, { array: true, nullable: true })
	checkpoints?: BoardImportCheckpointEmbeddable[];

	constructor(props: BoardImportJobEntityProps) {
		super();
		if (props.id) {
			this.id = props.id;
		}
		this.status = props.status;
		this.userId = props.userId;
		this.link = props.link;
		this.content = props.content;
		this.sourceType = props.sourceType;
		this.targetType = props.targetType;
		this.targetId = props.targetId;
		this.expiresAt = props.expiresAt;
		this.attempts = props.attempts;
		this.startedAt = props.startedAt;
		this.endedAt = props.endedAt;
		this.boardId = props.boardId;
		this.failureReason = props.failureReason;
		this.isHidden = props.isHidden;
		this.plan = props.plan;
		this.checkpoints = props.checkpoints;
	}
}
