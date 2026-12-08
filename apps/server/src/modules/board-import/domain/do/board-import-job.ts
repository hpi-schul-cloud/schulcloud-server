import { type AuthorizableObject, DomainObject } from '@shared/domain/domain-object';
import { type EntityId } from '@shared/domain/types';
import {
	BOARD_PLAN_VERSION,
	type BoardImportCheckpoint,
	type BoardImportJobLogReason,
	BoardImportJobStatus,
	type BoardImportNote,
	type BoardImportProgress,
	type BoardImportSource,
	type BoardImportTarget,
	type BoardPlan,
	type PlannedCard,
	type PlannedElement,
	PlannedElementType,
} from '../type';

export interface BoardImportJobProps extends AuthorizableObject {
	status: BoardImportJobStatus;

	userId: EntityId;

	source: BoardImportSource;

	target: BoardImportTarget;

	expiresAt: Date;

	attempts: number;

	createdAt?: Date;

	startedAt?: Date;

	boardId?: EntityId;

	failureReason?: BoardImportJobLogReason;

	plan?: BoardPlan;

	checkpoints: BoardImportCheckpoint[];
}

const countFiles = (elements: PlannedElement[]): number =>
	elements.filter((element) => element.type === PlannedElementType.FILE).length;

const countCardsAndFiles = (cards: PlannedCard[]): number =>
	cards.reduce((count, card) => count + 1 + countFiles(card.elements), 0);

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

	get createdAt(): Date | undefined {
		return this.props.createdAt;
	}

	get startedAt(): Date | undefined {
		return this.props.startedAt;
	}

	get boardId(): EntityId | undefined {
		return this.props.boardId;
	}

	get failureReason(): BoardImportJobLogReason | undefined {
		return this.props.failureReason;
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

		const total = plan.columns.reduce((count, column) => count + 1 + countCardsAndFiles(column.cards), 0);
		// The position links a checkpoint to its column of the plan.
		const imported = plan.columns.slice(0, checkpoints.length).reduce((count, column, columnIndex) => {
			const { cardIds, openCard } = checkpoints[columnIndex];
			const closedCards = column.cards.slice(0, cardIds.length);
			const openCardElements = column.cards.at(cardIds.length)?.elements ?? [];
			const openCardFiles = countFiles(openCardElements.slice(0, openCard?.writtenElements ?? 0));

			return count + 1 + countCardsAndFiles(closedCards) + openCardFiles;
		}, 0);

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
		const isClosed =
			this.props.status === BoardImportJobStatus.FINISHED || this.props.status === BoardImportJobStatus.FAILED;

		return isClosed;
	}
}
