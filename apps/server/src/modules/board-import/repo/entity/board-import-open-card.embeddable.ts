import { Embeddable, Property } from '@mikro-orm/decorators/legacy';
import { ObjectId } from '@mikro-orm/mongodb';

@Embeddable()
export class BoardImportOpenCardEmbeddable {
	@Property()
	cardId: ObjectId;

	@Property()
	elementIds: (ObjectId | null)[];

	@Property()
	writtenElements: number;

	@Property({ nullable: true })
	h5pElementIndex?: number;

	@Property({ nullable: true })
	h5pElementId?: ObjectId;

	constructor(props: BoardImportOpenCardEmbeddable) {
		this.cardId = props.cardId;
		this.elementIds = props.elementIds;
		this.writtenElements = props.writtenElements;
		this.h5pElementIndex = props.h5pElementIndex;
		this.h5pElementId = props.h5pElementId;
	}
}
