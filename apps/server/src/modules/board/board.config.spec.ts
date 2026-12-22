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

	it('accepts a configured interval below the default', async () => {
		const config = plainToInstance(BoardPublicApiConfig, { boardReaderRefreshIntervalMs: 1000 });
		expect(await validate(config)).toEqual([]);
	});

	it('rejects a fractional interval', async () => {
		const interval = 5000.5;
		const config = plainToInstance(BoardPublicApiConfig, { boardReaderRefreshIntervalMs: interval });
		expect((await validate(config)).some((error) => error.property === 'boardReaderRefreshIntervalMs')).toBe(true);
	});
});
