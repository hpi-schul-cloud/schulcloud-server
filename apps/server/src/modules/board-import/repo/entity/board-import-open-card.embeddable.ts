import { Embeddable, Property } from '@mikro-orm/core';
import { ObjectId } from '@mikro-orm/mongodb';

@Embeddable()
export class BoardImportOpenCardEmbeddable {
	@Property()
	cardId: ObjectId;

	@Property()
	elementIds: (ObjectId | null)[];

	@Property()
	writtenElements: number;

	constructor(props: BoardImportOpenCardEmbeddable) {
		this.cardId = props.cardId;
		this.elementIds = props.elementIds;
		this.writtenElements = props.writtenElements;
	}
}
