import { Embeddable, Embedded, Property } from '@mikro-orm/core';
import { ObjectId } from '@mikro-orm/mongodb';
import { BoardImportNoteEmbeddable } from './board-import-note.embeddable';

@Embeddable()
export class BoardImportCheckpointEmbeddable {
	@Property()
	columnId: ObjectId;

	@Property()
	cardIds: ObjectId[];

	@Embedded(() => BoardImportNoteEmbeddable, { array: true, nullable: true })
	notes?: BoardImportNoteEmbeddable[];

	constructor(props: BoardImportCheckpointEmbeddable) {
		this.columnId = props.columnId;
		this.cardIds = props.cardIds;
		this.notes = props.notes;
	}
}
