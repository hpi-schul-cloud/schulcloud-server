import { Embeddable, Enum, Property } from '@mikro-orm/decorators/legacy';
import { CustomParameterLocation, CustomParameterScope, CustomParameterType } from '../../../../common/enum';

@Embeddable()
export class CustomParameterEntity {
	@Property()
	name: string;

	@Property()
	displayName: string;

	@Property({ nullable: true })
	description?: string;

	@Property({ nullable: true })
	default?: string;

	@Property({ nullable: true })
	regex?: string;

	@Property({ nullable: true })
	regexComment?: string;

	@Enum({ type: 'string', runtimeType: 'string' })
	scope: CustomParameterScope;

	@Enum({ type: 'string', runtimeType: 'string' })
	location: CustomParameterLocation;

	@Enum({ type: 'string', runtimeType: 'string' })
	type: CustomParameterType;

	@Property()
	isOptional: boolean;

	@Property({ default: false })
	isProtected: boolean;

	constructor(props: CustomParameterEntity) {
		this.name = props.name;
		this.displayName = props.displayName;
		this.description = props.description;
		this.default = props.default;
		this.location = props.location;
		this.scope = props.scope;
		this.type = props.type;
		this.regex = props.regex;
		this.regexComment = props.regexComment;
		this.isOptional = props.isOptional;
		this.isProtected = props.isProtected;
	}
}
