import { Embeddable, Embedded, Property } from '@mikro-orm/decorators/legacy';
import { ObjectId } from '@mikro-orm/mongodb';
import { BoardImportNoteEmbeddable } from './board-import-note.embeddable';
import { BoardImportOpenCardEmbeddable } from './board-import-open-card.embeddable';

@Embeddable()
export class BoardImportCheckpointEmbeddable {
	@Property()
	columnId: ObjectId;

	@Property()
	cardIds: ObjectId[];

	@Embedded(() => BoardImportNoteEmbeddable, { array: true, nullable: true })
	notes?: BoardImportNoteEmbeddable[];

	@Embedded(() => BoardImportOpenCardEmbeddable, { object: true, nullable: true })
	openCard?: BoardImportOpenCardEmbeddable;

	constructor(props: BoardImportCheckpointEmbeddable) {
		this.columnId = props.columnId;
		this.cardIds = props.cardIds;
		this.notes = props.notes;
		this.openCard = props.openCard;
	}
}
