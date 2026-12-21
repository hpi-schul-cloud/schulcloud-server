import { Embeddable, Property } from '@mikro-orm/core';

export interface HelpDocumentSectionProps {
	title: string;
	content: string;
}

@Embeddable()
export class HelpDocumentSectionEmbeddable {
	@Property()
	title: string;

	/** HTML maintained by migrations */
	@Property()
	content: string;

	constructor(props: HelpDocumentSectionProps) {
		this.title = props.title;
		this.content = props.content;
	}
}
