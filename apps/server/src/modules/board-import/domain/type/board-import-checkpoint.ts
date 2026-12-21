import { type EntityId } from '@shared/domain/types';
import { type BoardImportNote } from './board-import-note';

// One created column of the board plan with its created cards. The checkpoints of a job and the cards of a
// checkpoint have the order of the plan, so the position links a checkpoint to its part of the plan.
export interface BoardImportCheckpoint {
	columnId: EntityId;
	cardIds: EntityId[];
	// The notes that the exporter wrote for the cards of this column.
	notes: BoardImportNote[];
	// The card after the cards of cardIds, while its elements are written. See ADR 0021.
	openCard?: BoardImportOpenCard;
}

export interface BoardImportOpenCard {
	cardId: EntityId;
	// One entry for each element of the planned card, in its order. An element that the board does not get has no ID.
	elementIds: (EntityId | undefined)[];
	// The number of elements of the planned card, from its start, that need no more work.
	writtenElements: number;
	// The H5P element that the exporter created for the H5P file at this position of the planned card. The card can
	// have other H5P elements outside the plan next to it. See ADR 0029.
	h5pElement?: { elementIndex: number; elementId: EntityId };
}
