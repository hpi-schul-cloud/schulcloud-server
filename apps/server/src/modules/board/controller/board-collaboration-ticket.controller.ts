import { JWT, JwtAuthentication } from '@infra/auth-guard';
import { Controller, Post } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { BoardCollaborationTicketService } from '../ticket';
import { BoardCollaborationTicketResponse } from './dto';

@ApiTags('Board')
@JwtAuthentication()
@Controller('board-collaboration-tickets')
export class BoardCollaborationTicketController {
	constructor(private readonly boardCollaborationTicketService: BoardCollaborationTicketService) {}

	@ApiOperation({ summary: 'Create a short-lived, single-use ticket for the board collaboration websocket.' })
	@ApiResponse({ status: 201, type: BoardCollaborationTicketResponse })
	@ApiResponse({ status: 401, description: 'Unauthorized' })
	@Post()
	public async createTicket(@JWT() jwt: string): Promise<BoardCollaborationTicketResponse> {
		const ticket = await this.boardCollaborationTicketService.createTicket(jwt);

		return new BoardCollaborationTicketResponse(ticket);
	}
}
