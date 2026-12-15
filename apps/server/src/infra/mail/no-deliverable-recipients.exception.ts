import { ServiceUnavailableException } from '@nestjs/common';

export class NoDeliverableRecipientsException extends ServiceUnavailableException {
	constructor() {
		super('The email has no deliverable recipients');
	}
}
