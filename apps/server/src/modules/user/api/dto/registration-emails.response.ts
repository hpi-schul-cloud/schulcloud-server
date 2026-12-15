import { ApiProperty } from '@nestjs/swagger';

export class RegistrationEmailsResponse {
	@ApiProperty({ description: 'Number of registration emails queued for delivery' })
	queued: number;

	@ApiProperty({ description: 'Number of recipients blocked by the email domain filter' })
	blocked: number;

	constructor(queued = 0, blocked = 0) {
		this.queued = queued;
		this.blocked = blocked;
	}
}
