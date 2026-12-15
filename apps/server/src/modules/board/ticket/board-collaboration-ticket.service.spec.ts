import { type StorageClient } from '@infra/valkey-client';
import { BoardCollaborationTicketService } from './board-collaboration-ticket.service';

const createStorageClient = (): StorageClient & { set: jest.Mock } => {
	const store = new Map<string, string>();

	return {
		get: (key: string) => Promise.resolve(store.get(key) ?? null),
		set: jest.fn((key: string, value: string) => {
			store.set(key, value);
			return Promise.resolve();
		}),
		del: (key: string) => Promise.resolve(store.delete(key) ? 1 : 0),
		ttl: () => Promise.resolve(-1),
		keys: () => Promise.resolve([...store.keys()]),
		on: jest.fn(),
	};
};

describe(BoardCollaborationTicketService.name, () => {
	let storageClient: ReturnType<typeof createStorageClient>;
	let service: BoardCollaborationTicketService;

	beforeEach(() => {
		storageClient = createStorageClient();
		service = new BoardCollaborationTicketService(storageClient);
	});

	describe('createTicket', () => {
		it('should return a different url-safe ticket on every call', async () => {
			const ticket1 = await service.createTicket('jwt');
			const ticket2 = await service.createTicket('jwt');

			expect(ticket1).toMatch(/^[A-Za-z0-9_-]{43}$/);
			expect(ticket1).not.toEqual(ticket2);
		});

		it('should store the jwt with a short ttl', async () => {
			const ticket = await service.createTicket('the-jwt');

			expect(storageClient.set).toHaveBeenCalledWith(
				`board-collaboration-ticket:${ticket}`,
				'the-jwt',
				BoardCollaborationTicketService.TTL_SECONDS
			);
		});
	});

	describe('redeemTicket', () => {
		it('should return the jwt only once', async () => {
			const ticket = await service.createTicket('the-jwt');

			const first = await service.redeemTicket(ticket);
			const second = await service.redeemTicket(ticket);

			expect(first).toBe('the-jwt');
			expect(second).toBeNull();
		});

		it('should return the jwt only once for concurrent redemptions', async () => {
			const ticket = await service.createTicket('the-jwt');

			const results = await Promise.all([service.redeemTicket(ticket), service.redeemTicket(ticket)]);

			expect(results.filter((result) => result === 'the-jwt')).toHaveLength(1);
		});

		it.each([undefined, 42, '', 'short', `${'a'.repeat(42)}*`, { ticket: 'x' }])(
			'should return null for malformed ticket %p',
			async (ticket) => {
				const result = await service.redeemTicket(ticket);

				expect(result).toBeNull();
			}
		);
	});
});
