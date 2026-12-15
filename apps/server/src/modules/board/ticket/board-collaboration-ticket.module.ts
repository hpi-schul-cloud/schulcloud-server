import {
	SESSION_VALKEY_CLIENT_CONFIG_TOKEN,
	ValkeyClientModule,
	ValkeyClientSessionConfig,
} from '@infra/valkey-client';
import { Module } from '@nestjs/common';
import { BOARD_COLLABORATION_TICKET_VALKEY_CLIENT } from './board-collaboration-ticket.constants';
import { BoardCollaborationTicketService } from './board-collaboration-ticket.service';

@Module({
	imports: [
		ValkeyClientModule.register({
			clientInjectionToken: BOARD_COLLABORATION_TICKET_VALKEY_CLIENT,
			configInjectionToken: SESSION_VALKEY_CLIENT_CONFIG_TOKEN,
			configConstructor: ValkeyClientSessionConfig,
		}),
	],
	providers: [BoardCollaborationTicketService],
	exports: [BoardCollaborationTicketService],
})
export class BoardCollaborationTicketModule {}
