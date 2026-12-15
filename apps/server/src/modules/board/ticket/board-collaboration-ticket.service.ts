import { StorageClient } from '@infra/valkey-client';
import { Inject, Injectable } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { BOARD_COLLABORATION_TICKET_VALKEY_CLIENT } from './board-collaboration-ticket.constants';

const KEY_PREFIX = 'board-collaboration-ticket:';
const TICKET_BYTES = 32;
const TICKET_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/**
 * Short-lived, single-use tickets for the board collaboration websocket.
 * They allow the websocket to run on a different host than the api, where the host-only jwt cookie is not sent,
 * without exposing the jwt to javascript.
 */
@Injectable()
export class BoardCollaborationTicketService {
	public static readonly TTL_SECONDS = 30;

	constructor(@Inject(BOARD_COLLABORATION_TICKET_VALKEY_CLIENT) private readonly storageClient: StorageClient) {}

	public async createTicket(jwt: string): Promise<string> {
		const ticket = randomBytes(TICKET_BYTES).toString('base64url');

		await this.storageClient.set(this.buildKey(ticket), jwt, BoardCollaborationTicketService.TTL_SECONDS);

		return ticket;
	}

	public async redeemTicket(ticket: unknown): Promise<string | null> {
		if (typeof ticket !== 'string' || !TICKET_PATTERN.test(ticket)) {
			return null;
		}

		const key = this.buildKey(ticket);
		const jwt = await this.storageClient.get(key);
		if (!jwt) {
			return null;
		}

		// Only the caller that actually deletes the entry may use it, so a ticket can be redeemed exactly once.
		const deletedCount = await this.storageClient.del(key);

		return deletedCount === 1 ? jwt : null;
	}

	private buildKey(ticket: string): string {
		return `${KEY_PREFIX}${ticket}`;
	}
}
