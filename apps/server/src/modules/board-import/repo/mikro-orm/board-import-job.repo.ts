import { Logger } from '@infra/logger';
import { type EntityData, type EntityName, QueryOrder } from '@mikro-orm/core';
import { EntityManager, ObjectId } from '@mikro-orm/mongodb';
import { Injectable } from '@nestjs/common';
import { Page } from '@shared/domain/domainobject';
import { type Pagination } from '@shared/domain/interface';
import { type EntityId } from '@shared/domain/types';
import { BaseDomainObjectRepo } from '@shared/repo/base-domain-object.repo';
import {
	type BoardImportJob,
	type BoardImportJobCount,
	BoardImportJobLogReason,
	BoardImportJobRejectedError,
	type BoardImportJobRepo,
	type BoardImportNote,
	type BoardImportOpenCard,
	type BoardImportTarget,
	type BoardPlan,
	BoardImportJobStatus,
	BoardImportJobUnreadableError,
} from '../../domain';
import { BoardImportJobEntity } from '../entity';
import { BoardImportJobMapper } from '../mapper';

interface AttemptUpdate {
	$set?: Record<string, unknown>;
	$unset?: Record<string, ''>;
	$push?: Record<string, unknown>;
}

const OPEN_STATUSES = [BoardImportJobStatus.WAITING, BoardImportJobStatus.RUNNING];

interface JobCountGroup {
	_id: { sourceType: string; status: BoardImportJobStatus };
	count: number;
}

@Injectable()
export class BoardImportJobMikroOrmRepo
	extends BaseDomainObjectRepo<BoardImportJob, BoardImportJobEntity>
	implements BoardImportJobRepo
{
	constructor(
		em: EntityManager,
		private readonly logger: Logger
	) {
		super(em);
	}

	protected get entityName(): EntityName<BoardImportJobEntity> {
		return BoardImportJobEntity;
	}

	protected mapDOToEntityProperties(entityDO: BoardImportJob): EntityData<BoardImportJobEntity> {
		const entityProps = BoardImportJobMapper.mapDOToEntityProperties(entityDO);

		return entityProps;
	}

	public async findById(id: EntityId): Promise<BoardImportJob | null> {
		// The import API and the worker change the same jobs, so a cached entity can be out of date.
		const entity = await this.em.findOne(BoardImportJobEntity, { id }, { refresh: true });

		if (!entity) {
			return null;
		}

		const domainObject = this.mapEntityToDO(entity);

		return domainObject;
	}

	public async findByUserAndTarget(
		userId: EntityId,
		target: BoardImportTarget,
		pagination: Pagination
	): Promise<Page<BoardImportJob>> {
		const [entities, total] = await this.em.findAndCount(
			BoardImportJobEntity,
			{
				userId: new ObjectId(userId),
				targetType: target.type,
				targetId: new ObjectId(target.id),
				isHidden: { $ne: true },
			},
			{ orderBy: { createdAt: QueryOrder.DESC }, offset: pagination.skip, limit: pagination.limit, refresh: true }
		);
		const domainObjects = entities.flatMap((entity) => this.mapReadableEntityToDO(entity));
		const page = new Page(domainObjects, total);

		return page;
	}

	public async hideIfFailed(id: EntityId): Promise<boolean> {
		const updatedCount = await this.em.nativeUpdate(
			BoardImportJobEntity,
			{ id, status: BoardImportJobStatus.FAILED },
			{ isHidden: true, updatedAt: new Date() }
		);
		const isHidden = updatedCount > 0;

		return isHidden;
	}

	public async countOpenByUser(userId: EntityId, createdAfter: Date): Promise<number> {
		const count = await this.em.count(BoardImportJobEntity, {
			userId: new ObjectId(userId),
			status: { $in: OPEN_STATUSES },
			createdAt: { $gt: createdAfter },
		});

		return count;
	}

	public async startAttempt(id: EntityId, now: Date): Promise<BoardImportJob | null> {
		const document = await this.em.getCollection(BoardImportJobEntity).findOneAndUpdate(
			{
				_id: new ObjectId(id),
				status: { $in: OPEN_STATUSES },
			},
			[
				{
					$set: {
						status: BoardImportJobStatus.RUNNING,
						attempts: { $add: [{ $ifNull: ['$attempts', 0] }, 1] },
						startedAt: { $ifNull: ['$startedAt', now] },
						updatedAt: now,
					},
				},
			],
			{ returnDocument: 'after' }
		);

		if (!document) {
			return null;
		}

		const entity = this.em.map(BoardImportJobEntity, document);
		const domainObject = this.mapEntityToDO(entity);

		return domainObject;
	}

	public async finishAttempt(id: EntityId, attempts: number): Promise<boolean> {
		const isClosed = await this.closeAttempt(id, attempts, { status: BoardImportJobStatus.FINISHED });

		return isClosed;
	}

	public async failAttempt(id: EntityId, attempts: number, reason: BoardImportJobLogReason): Promise<boolean> {
		const isClosed = await this.closeAttempt(id, attempts, {
			status: BoardImportJobStatus.FAILED,
			failureReason: reason,
		});

		return isClosed;
	}

	public async failIfWaiting(id: EntityId): Promise<boolean> {
		const now = new Date();
		const updatedCount = await this.em.nativeUpdate(
			BoardImportJobEntity,
			{ id, status: BoardImportJobStatus.WAITING },
			{ status: BoardImportJobStatus.FAILED, endedAt: now, updatedAt: now }
		);
		const isFailed = updatedCount > 0;

		return isFailed;
	}

	public async failIfOpen(id: EntityId): Promise<boolean> {
		const now = new Date();
		const updatedCount = await this.em.nativeUpdate(
			BoardImportJobEntity,
			{ id, status: { $in: OPEN_STATUSES } },
			{ status: BoardImportJobStatus.FAILED, endedAt: now, updatedAt: now }
		);
		const isFailed = updatedCount > 0;

		return isFailed;
	}

	public async failIfOverdue(id: EntityId, createdBefore: Date, startedBefore: Date): Promise<boolean> {
		const updatedCount = await this.em.nativeUpdate(
			BoardImportJobEntity,
			{
				id,
				status: { $in: OPEN_STATUSES },
				$or: [{ startedAt: null, createdAt: { $lt: createdBefore } }, { startedAt: { $lt: startedBefore } }],
			},
			{ status: BoardImportJobStatus.FAILED, updatedAt: new Date() }
		);
		const isFailed = updatedCount > 0;

		return isFailed;
	}

	public async countJobs(
		statuses: BoardImportJobStatus[],
		maxTimeInMs: number,
		startedBefore?: Date
	): Promise<BoardImportJobCount[]> {
		const match = {
			status: { $in: statuses },
			...(startedBefore && { startedAt: { $lt: startedBefore } }),
		};
		const groups = await this.em
			.getCollection(BoardImportJobEntity)
			.aggregate<JobCountGroup>(
				[{ $match: match }, { $group: { _id: { sourceType: '$sourceType', status: '$status' }, count: { $sum: 1 } } }],
				{ maxTimeMS: maxTimeInMs }
			)
			.toArray();
		const counts = groups.map(({ _id, count }) => {
			return { sourceType: _id.sourceType, status: _id.status, count };
		});

		return counts;
	}

	public async setBoardId(id: EntityId, attempts: number, boardId: EntityId): Promise<void> {
		await this.updateInAttempt(id, attempts, { $set: { boardId: new ObjectId(boardId) } });
	}

	public async resetBoard(id: EntityId, attempts: number): Promise<void> {
		await this.updateInAttempt(id, attempts, { $unset: { boardId: '', checkpoints: '' } });
	}

	public async setPlan(id: EntityId, attempts: number, plan: BoardPlan): Promise<void> {
		// Each later attempt runs from the plan, so the job keeps no copy of the export file.
		await this.updateInAttempt(id, attempts, { $set: { plan }, $unset: { content: '' } });
	}

	public async addColumnCheckpoint(id: EntityId, attempts: number, columnId: EntityId): Promise<void> {
		const checkpoint = BoardImportJobMapper.mapCheckpointToEmbeddable({ columnId, cardIds: [], notes: [] });

		await this.updateInAttempt(id, attempts, { $push: { checkpoints: checkpoint } });
	}

	public async setOpenCard(
		id: EntityId,
		attempts: number,
		columnIndex: number,
		openCard: BoardImportOpenCard,
		notes: BoardImportNote[]
	): Promise<void> {
		const storedOpenCard = BoardImportJobMapper.mapOpenCardToEmbeddable(openCard);

		await this.updateInAttempt(id, attempts, {
			$set: { [`checkpoints.${columnIndex}.openCard`]: storedOpenCard },
			$push: this.pushNotes(columnIndex, notes),
		});
	}

	public async setWrittenElements(
		id: EntityId,
		attempts: number,
		columnIndex: number,
		writtenElements: number,
		notes: BoardImportNote[]
	): Promise<void> {
		await this.updateInAttempt(id, attempts, {
			$set: { [`checkpoints.${columnIndex}.openCard.writtenElements`]: writtenElements },
			$push: this.pushNotes(columnIndex, notes),
		});
	}

	public async setOpenCardH5pElement(
		id: EntityId,
		attempts: number,
		columnIndex: number,
		h5pElement: { elementIndex: number; elementId: EntityId }
	): Promise<void> {
		await this.updateInAttempt(id, attempts, {
			$set: {
				[`checkpoints.${columnIndex}.openCard.h5pElementIndex`]: h5pElement.elementIndex,
				[`checkpoints.${columnIndex}.openCard.h5pElementId`]: new ObjectId(h5pElement.elementId),
			},
		});
	}

	public async closeOpenCard(id: EntityId, attempts: number, columnIndex: number, cardId: EntityId): Promise<void> {
		await this.updateInAttempt(id, attempts, {
			$push: { [`checkpoints.${columnIndex}.cardIds`]: new ObjectId(cardId) },
			$unset: { [`checkpoints.${columnIndex}.openCard`]: '' },
		});
	}

	private pushNotes(columnIndex: number, notes: BoardImportNote[]): Record<string, unknown> {
		const storedNotes = BoardImportJobMapper.mapNotesToEmbeddables(notes);
		const push = { [`checkpoints.${columnIndex}.notes`]: { $each: storedNotes } };

		return push;
	}

	private async updateInAttempt(id: EntityId, attempts: number, update: AttemptUpdate): Promise<void> {
		const result = await this.em.getCollection(BoardImportJobEntity).updateOne(
			{ _id: new ObjectId(id), status: BoardImportJobStatus.RUNNING, attempts },
			{ ...update, $set: { ...update.$set, updatedAt: new Date() } },
			// Without this option, the driver stores the fields that a note does not have as null.
			{ ignoreUndefined: true }
		);

		if (result.matchedCount === 0) {
			throw new BoardImportJobRejectedError(BoardImportJobLogReason.OUTDATED_ATTEMPT);
		}
	}

	private async closeAttempt(
		id: EntityId,
		attempts: number,
		endState: Pick<EntityData<BoardImportJobEntity>, 'status' | 'failureReason'>
	): Promise<boolean> {
		const now = new Date();
		const updatedCount = await this.em.nativeUpdate(
			BoardImportJobEntity,
			{ id, status: BoardImportJobStatus.RUNNING, attempts },
			{ ...endState, endedAt: now, updatedAt: now }
		);
		const isClosed = updatedCount > 0;

		return isClosed;
	}

	private mapReadableEntityToDO(entity: BoardImportJobEntity): BoardImportJob[] {
		try {
			const domainObject = BoardImportJobMapper.mapEntityToDO(entity);

			return [domainObject];
		} catch {
			this.logger.warning('Board import job skipped', {
				jobId: entity.id,
				reason: BoardImportJobLogReason.JOB_UNREADABLE,
			});

			return [];
		}
	}

	private mapEntityToDO(entity: BoardImportJobEntity): BoardImportJob {
		try {
			const domainObject = BoardImportJobMapper.mapEntityToDO(entity);

			return domainObject;
		} catch (error) {
			throw new BoardImportJobUnreadableError(error);
		}
	}
}
