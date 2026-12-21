import { type Page } from '@shared/domain/domainobject';
import { type Pagination } from '@shared/domain/interface';
import { type EntityId } from '@shared/domain/types';
import { type BoardImportJob } from '../do';
import {
	type BoardImportJobCount,
	type BoardImportJobLogReason,
	type BoardImportJobStatus,
	type BoardImportNote,
	type BoardImportOpenCard,
	type BoardImportTarget,
	type BoardPlan,
} from '../type';

export interface BoardImportJobRepo {
	save(job: BoardImportJob): Promise<BoardImportJob>;

	// Throws BoardImportJobUnreadableError when the stored job does not match the domain object.
	findById(id: EntityId): Promise<BoardImportJob | null>;

	// Returns one page of the jobs of the user for the target that are not hidden, the newest first. Leaves out the
	// jobs that do not match the domain object, but counts them in the total.
	findByUserAndTarget(
		userId: EntityId,
		target: BoardImportTarget,
		pagination: Pagination
	): Promise<Page<BoardImportJob>>;

	// Marks the job as hidden only if it is failed. The job stays in the database until it expires.
	// Returns false when the job has another status.
	hideIfFailed(id: EntityId): Promise<boolean>;

	// Counts the jobs of the user that have no end status and were created after the given date.
	countOpenByUser(userId: EntityId, createdAfter: Date): Promise<number>;

	// Sets a job that has no end status to running and counts the attempt, in one database operation.
	// Returns null when no such job exists.
	startAttempt(id: EntityId, now: Date): Promise<BoardImportJob | null>;

	// Sets the job to finished only if it is running in the given attempt, so that a worker with an older attempt
	// cannot overwrite it. Returns false when the job has another status or attempt.
	finishAttempt(id: EntityId, attempts: number): Promise<boolean>;

	// Sets the job to failed with the reason, with the same attempt check as finishAttempt.
	failAttempt(id: EntityId, attempts: number, reason: BoardImportJobLogReason): Promise<boolean>;

	// Sets the job to failed only if it is still waiting. Returns false when the job has another status.
	failIfWaiting(id: EntityId): Promise<boolean>;

	// Sets the job to failed only if it has no end status. Does not read the other fields of the job.
	// Returns false when the job has an end status.
	failIfOpen(id: EntityId): Promise<boolean>;

	// Sets the job to failed only if it has no end status and is overdue: it did not start and was created before
	// createdBefore, or its first start was before startedBefore. Returns false in all other cases.
	failIfOverdue(id: EntityId, createdBefore: Date, startedBefore: Date): Promise<boolean>;

	// Counts the jobs with one of the statuses for each source and status. With startedBefore, it counts only the jobs
	// with a first start before that time. The database stops the query after maxTimeInMs and the promise rejects.
	countJobs(
		statuses: BoardImportJobStatus[],
		maxTimeInMs: number,
		startedBefore?: Date
	): Promise<BoardImportJobCount[]>;

	// The writes below belong to one attempt. They apply only if the job is running in the given attempt, so that a
	// worker with an older attempt cannot change the board data of a later attempt. If not, they throw
	// BoardImportJobRejectedError and change nothing.

	setBoardId(id: EntityId, attempts: number, boardId: EntityId): Promise<void>;

	// Removes the board and its checkpoints from the job. The plan stays.
	resetBoard(id: EntityId, attempts: number): Promise<void>;

	setPlan(id: EntityId, attempts: number, plan: BoardPlan): Promise<void>;

	// Adds the checkpoint of the next column of the plan.
	addColumnCheckpoint(id: EntityId, attempts: number, columnId: EntityId): Promise<void>;

	// Stores the next card of the column at the given position as its open card, together with the notes that the
	// exporter wrote for the card, in one database operation.
	setOpenCard(
		id: EntityId,
		attempts: number,
		columnIndex: number,
		openCard: BoardImportOpenCard,
		notes: BoardImportNote[]
	): Promise<void>;

	// Sets the number of elements of the open card that need no more work, together with the notes that the
	// exporter wrote for these elements, in one database operation.
	setWrittenElements(
		id: EntityId,
		attempts: number,
		columnIndex: number,
		writtenElements: number,
		notes: BoardImportNote[]
	): Promise<void>;

	// Stores the H5P element that the exporter created for the element at the given position of the open card.
	setOpenCardH5pElement(
		id: EntityId,
		attempts: number,
		columnIndex: number,
		h5pElement: { elementIndex: number; elementId: EntityId }
	): Promise<void>;

	// Adds the card to the cards of the checkpoint of the column at the given position and removes the open card,
	// in one database operation.
	closeOpenCard(id: EntityId, attempts: number, columnIndex: number, cardId: EntityId): Promise<void>;
}

export const BOARD_IMPORT_JOB_REPO = 'BOARD_IMPORT_JOB_REPO';
