import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { BoardPublicApiConfig } from './board.config';

describe('Board reader refresh interval', () => {
	it('defaults to five seconds', () => {
		expect(new BoardPublicApiConfig().boardReaderRefreshIntervalMs).toBe(5000);
	});

	it('accepts a longer interval from environment configuration', async () => {
		const config = plainToInstance(BoardPublicApiConfig, { boardReaderRefreshIntervalMs: '15000' });
		expect(config.boardReaderRefreshIntervalMs).toBe(15000);
		expect(await validate(config)).toEqual([]);
	});

	it('accepts the minimum interval of one second', async () => {
		const config = plainToInstance(BoardPublicApiConfig, { boardReaderRefreshIntervalMs: 1000 });
		expect(await validate(config)).toEqual([]);
	});

	it.each([-1, 0, 999, 5000.5])('rejects invalid interval %s', async (interval) => {
		const config = plainToInstance(BoardPublicApiConfig, { boardReaderRefreshIntervalMs: interval });
		expect((await validate(config)).some((error) => error.property === 'boardReaderRefreshIntervalMs')).toBe(true);
	});
});
