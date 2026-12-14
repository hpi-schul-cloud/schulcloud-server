import { Embedded, Entity, Property } from '@mikro-orm/core';
import { BaseEntity } from '@shared/domain/entity';
import { HelpDocumentSectionEmbeddable, HelpDocumentSectionProps } from './help-document-section.embeddable';

export interface HelpDocumentEntityProps {
	theme: string;
	data: HelpDocumentSectionProps[];
}

/**
 * Read-only view on the help documents of the legacy feathers service (`/help/documents`).
 * Only documents per theme are supported, documents per school or school group are not.
 */
@Entity({ tableName: 'helpdocuments' })
export class HelpDocumentEntity extends BaseEntity {
	@Property()
	theme: string;

	@Embedded(() => HelpDocumentSectionEmbeddable, { array: true })
	data: HelpDocumentSectionEmbeddable[];

	constructor(props: HelpDocumentEntityProps) {
		super();
		this.theme = props.theme;
		this.data = props.data.map((section) => new HelpDocumentSectionEmbeddable(section));
	}
}
