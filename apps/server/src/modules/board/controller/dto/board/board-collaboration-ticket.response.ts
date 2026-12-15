import { ApiProperty } from '@nestjs/swagger';

export class BoardCollaborationTicketResponse {
	@ApiProperty({ description: 'Single-use ticket to authenticate the board collaboration websocket connection.' })
	ticket: string;

	constructor(ticket: string) {
		this.ticket = ticket;
	}
}
