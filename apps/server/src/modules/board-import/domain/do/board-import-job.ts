import { type AuthorizableObject, DomainObject } from '@shared/domain/domain-object';
import { type EntityId } from '@shared/domain/types';
import {
	BOARD_IMPORT_OPEN_JOB_STATUSES,
	BOARD_PLAN_VERSION,
	type BoardImportCheckpoint,
	type BoardImportJobLogReason,
	type BoardImportJobStatus,
	type BoardImportNote,
	type BoardImportProgress,
	type BoardImportSource,
	type BoardImportTarget,
	type BoardPlan,
	type PlannedColumn,
} from '../type';

export interface BoardImportJobProps extends AuthorizableObject {
	status: BoardImportJobStatus;

	userId: EntityId;

	source: BoardImportSource;

	target: BoardImportTarget;

	expiresAt: Date;

	attempts: number;

	createdAt: Date;

	startedAt?: Date;

	endedAt?: Date;

	boardId?: EntityId;

	failureReason?: BoardImportJobLogReason;

	isHidden?: boolean;

	plan?: BoardPlan;

	checkpoints: BoardImportCheckpoint[];
}

const countCards = (columns: PlannedColumn[]): number =>
	columns.reduce((count, column) => count + column.cards.length, 0);

export class BoardImportJob extends DomainObject<BoardImportJobProps> {
	get status(): BoardImportJobStatus {
		return this.props.status;
	}

	get userId(): EntityId {
		return this.props.userId;
	}

	get source(): BoardImportSource {
		return this.props.source;
	}

	get target(): BoardImportTarget {
		return this.props.target;
	}

	get expiresAt(): Date {
		return this.props.expiresAt;
	}

	get attempts(): number {
		return this.props.attempts;
	}

	get createdAt(): Date {
		return this.props.createdAt;
	}

	get startedAt(): Date | undefined {
		return this.props.startedAt;
	}

	get endedAt(): Date | undefined {
		return this.props.endedAt;
	}

	get boardId(): EntityId | undefined {
		return this.props.boardId;
	}

	get failureReason(): BoardImportJobLogReason | undefined {
		return this.props.failureReason;
	}

	get isHidden(): boolean {
		return this.props.isHidden ?? false;
	}

	get plan(): BoardPlan | undefined {
		return this.props.plan;
	}

	get checkpoints(): BoardImportCheckpoint[] {
		return this.props.checkpoints;
	}

	// The notes of the plan, then the notes of the exporter in the order of the plan.
	public getAllNotes(): BoardImportNote[] {
		const planNotes = this.props.plan?.notes ?? [];
		const exporterNotes = this.props.checkpoints.flatMap((checkpoint) => checkpoint.notes);
		const notes = [...planNotes, ...exporterNotes];

		return notes;
	}

	public getProgress(): BoardImportProgress | undefined {
		const { plan, checkpoints } = this.props;
		if (plan?.version !== BOARD_PLAN_VERSION) {
			return undefined;
		}

		const total = countCards(plan.columns);
		// A card counts when it has all its elements, so the open card of a checkpoint does not count.
		const imported = checkpoints.reduce((count, checkpoint) => count + checkpoint.cardIds.length, 0);

		return { total, imported };
	}

	// The maximum duration counts from the first start. A job that did not start yet counts from now.
	public getDeadline(maxDurationInMs: number, now: Date): Date {
		const startedAt = this.props.startedAt ?? now;
		const deadline = new Date(startedAt.getTime() + maxDurationInMs);

		return deadline;
	}

	public hasAttemptsLeft(maxAttempts: number): boolean {
		const hasAttemptsLeft = this.props.attempts < maxAttempts;

		return hasAttemptsLeft;
	}

	public isClosed(): boolean {
		const isClosed = !BOARD_IMPORT_OPEN_JOB_STATUSES.includes(this.props.status);

		return isClosed;
	}
}
