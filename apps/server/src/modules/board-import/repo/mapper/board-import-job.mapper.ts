import { type EntityData } from '@mikro-orm/core';
import { ObjectId } from '@mikro-orm/mongodb';
import {
	type BoardImportCheckpoint,
	BoardImportJob,
	type BoardImportNote,
	type BoardImportOpenCard,
} from '../../domain';
import {
	BoardImportCheckpointEmbeddable,
	type BoardImportJobEntity,
	BoardImportNoteEmbeddable,
	BoardImportOpenCardEmbeddable,
} from '../entity';

export class BoardImportJobMapper {
	public static mapEntityToDO(entity: BoardImportJobEntity): BoardImportJob {
		const domainObject = new BoardImportJob({
			id: entity.id,
			status: entity.status,
			userId: entity.userId.toHexString(),
			source: { type: entity.sourceType, link: entity.link ?? undefined, content: entity.content ?? undefined },
			target: { type: entity.targetType, id: entity.targetId.toHexString() },
			expiresAt: entity.expiresAt,
			// A job that was stored without a counter has had no attempt.
			attempts: entity.attempts ?? 0,
			createdAt: entity.createdAt,
			startedAt: entity.startedAt,
			endedAt: entity.endedAt ?? undefined,
			boardId: entity.boardId?.toHexString(),
			failureReason: entity.failureReason,
			isHidden: entity.isHidden ?? undefined,
			plan: entity.plan,
			checkpoints: (entity.checkpoints ?? []).map((checkpoint) => BoardImportJobMapper.mapCheckpointToDO(checkpoint)),
		});

		return domainObject;
	}

	public static mapDOToEntityProperties(domainObject: BoardImportJob): EntityData<BoardImportJobEntity> {
		const props: EntityData<BoardImportJobEntity> = {
			status: domainObject.status,
			userId: new ObjectId(domainObject.userId),
			link: domainObject.source.link,
			content: domainObject.source.content,
			sourceType: domainObject.source.type,
			targetType: domainObject.target.type,
			targetId: new ObjectId(domainObject.target.id),
			expiresAt: domainObject.expiresAt,
			attempts: domainObject.attempts,
			startedAt: domainObject.startedAt,
			endedAt: domainObject.endedAt,
			boardId: domainObject.boardId ? new ObjectId(domainObject.boardId) : undefined,
			failureReason: domainObject.failureReason,
			isHidden: domainObject.isHidden || undefined,
			plan: domainObject.plan,
			checkpoints: domainObject.checkpoints.map((checkpoint) =>
				BoardImportJobMapper.mapCheckpointToEmbeddable(checkpoint)
			),
		};

		return props;
	}

	public static mapCheckpointToEmbeddable(checkpoint: BoardImportCheckpoint): BoardImportCheckpointEmbeddable {
		const embeddable = new BoardImportCheckpointEmbeddable({
			columnId: new ObjectId(checkpoint.columnId),
			cardIds: checkpoint.cardIds.map((cardId) => new ObjectId(cardId)),
			notes: BoardImportJobMapper.mapNotesToEmbeddables(checkpoint.notes),
			openCard: checkpoint.openCard && BoardImportJobMapper.mapOpenCardToEmbeddable(checkpoint.openCard),
		});

		return embeddable;
	}

	public static mapOpenCardToEmbeddable(openCard: BoardImportOpenCard): BoardImportOpenCardEmbeddable {
		const embeddable = new BoardImportOpenCardEmbeddable({
			cardId: new ObjectId(openCard.cardId),
			elementIds: openCard.elementIds.map((elementId) => (elementId === undefined ? null : new ObjectId(elementId))),
			writtenElements: openCard.writtenElements,
			h5pElementIndex: openCard.h5pElement?.elementIndex,
			h5pElementId: openCard.h5pElement && new ObjectId(openCard.h5pElement.elementId),
		});

		return embeddable;
	}

	public static mapNotesToEmbeddables(notes: BoardImportNote[]): BoardImportNoteEmbeddable[] {
		const embeddables = notes.map((note) => new BoardImportNoteEmbeddable(note));

		return embeddables;
	}

	private static mapNotesToDO(notes: BoardImportNoteEmbeddable[]): BoardImportNote[] {
		const domainNotes = notes.map((note) => {
			return { ...note };
		});

		return domainNotes;
	}

	private static mapCheckpointToDO(checkpoint: BoardImportCheckpointEmbeddable): BoardImportCheckpoint {
		const domainCheckpoint: BoardImportCheckpoint = {
			columnId: checkpoint.columnId.toHexString(),
			cardIds: checkpoint.cardIds.map((cardId) => cardId.toHexString()),
			notes: BoardImportJobMapper.mapNotesToDO(checkpoint.notes ?? []),
			openCard: checkpoint.openCard ? BoardImportJobMapper.mapOpenCardToDO(checkpoint.openCard) : undefined,
		};

		return domainCheckpoint;
	}

	private static mapOpenCardToDO(openCard: BoardImportOpenCardEmbeddable): BoardImportOpenCard {
		const domainOpenCard: BoardImportOpenCard = {
			cardId: openCard.cardId.toHexString(),
			elementIds: openCard.elementIds.map((elementId) => elementId?.toHexString()),
			writtenElements: openCard.writtenElements,
			h5pElement:
				typeof openCard.h5pElementIndex === 'number' && openCard.h5pElementId
					? { elementIndex: openCard.h5pElementIndex, elementId: openCard.h5pElementId.toHexString() }
					: undefined,
		};

		return domainOpenCard;
	}
}
