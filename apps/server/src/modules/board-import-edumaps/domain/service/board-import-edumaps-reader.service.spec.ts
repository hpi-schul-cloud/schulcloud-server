import {
	BoardImportJobLogReason,
	BoardImportJobRejectedError,
	BoardImportSourceReaderRegistryService,
} from '@modules/board-import';
import { boardImportJobFactory } from '@modules/board-import/testing';
import { Test, type TestingModule } from '@nestjs/testing';
import { BOARD_IMPORT_EDUMAPS_SOURCE_TYPE } from '../../board-import-edumaps.constants';
import { readEdumapsFixture } from '../../testing';
import { BoardImportEdumapsReaderService } from './board-import-edumaps-reader.service';

describe(BoardImportEdumapsReaderService.name, () => {
	let module: TestingModule;
	let service: BoardImportEdumapsReaderService;

	const boardTitle = 'Testboard';

	beforeAll(async () => {
		module = await Test.createTestingModule({
			providers: [BoardImportEdumapsReaderService, BoardImportSourceReaderRegistryService],
		}).compile();

		service = module.get(BoardImportEdumapsReaderService);
	});

	afterAll(async () => {
		await module.close();
	});

	const setupJob = (content: string | undefined) => {
		const job = boardImportJobFactory.build({
			source: { type: BOARD_IMPORT_EDUMAPS_SOURCE_TYPE, link: undefined, content },
		});

		return { job };
	};

	const readBoardError = async (
		...args: Parameters<BoardImportEdumapsReaderService['readBoard']>
	): Promise<unknown> => {
		try {
			await service.readBoard(...args);
		} catch (error: unknown) {
			return error;
		}

		return undefined;
	};

	const expectNotReadable = (error: unknown): void => {
		expect(error).toBeInstanceOf(BoardImportJobRejectedError);
		expect(error).toHaveProperty('reason', BoardImportJobLogReason.SOURCE_NOT_READABLE);
	};

	describe('when the service is created', () => {
		it('should register itself as the reader of Edumaps', () => {
			const registry = module.get(BoardImportSourceReaderRegistryService);

			const result = registry.findByType(BOARD_IMPORT_EDUMAPS_SOURCE_TYPE);

			expect(result).toBe(service);
		});

		it('should have the type of Edumaps', () => {
			expect(service.type).toEqual(BOARD_IMPORT_EDUMAPS_SOURCE_TYPE);
		});
	});

	describe('readBoard', () => {
		describe('when the job has the content of an export', () => {
			const setup = () => {
				const content = readEdumapsFixture('export-pinboard.json');
				const { job } = setupJob(content);

				const expectedBoard = {
					version: 1,
					source: { type: BOARD_IMPORT_EDUMAPS_SOURCE_TYPE },
					title: boardTitle,
					description: '',
					sections: [],
				};

				return { job, content, expectedBoard };
			};

			it('should return the board with the title of the map, an empty description and no sections', async () => {
				const { job, expectedBoard } = setup();

				const result = await service.readBoard(job);

				expect(result).toEqual(expectedBoard);
			});

			it('should return the source without the content of the file', async () => {
				const { job, content } = setup();

				const result = await service.readBoard(job);

				expect(job.source.content).toEqual(content);
				expect(result.source).not.toHaveProperty('content');
				expect(JSON.stringify(result)).not.toContain('formatversion');
			});
		});

		describe('when the job has no content', () => {
			const setup = () => {
				const { job } = setupJob(undefined);

				return { job };
			};

			it('should reject the job', async () => {
				const { job } = setup();

				const error = await readBoardError(job);

				expect(job.source.content).toBeUndefined();
				expectNotReadable(error);
			});
		});

		describe('when the job has a link and no content', () => {
			const setup = () => {
				const job = boardImportJobFactory.build({
					source: { type: BOARD_IMPORT_EDUMAPS_SOURCE_TYPE, link: 'https://www.edumaps.de/1/2/x/y' },
				});

				return { job };
			};

			it('should reject the job', async () => {
				const { job } = setup();

				const error = await readBoardError(job);

				expectNotReadable(error);
			});
		});

		describe('when the content of the job is not an export', () => {
			it.each([
				'not json',
				'[]',
				JSON.stringify({ formatversion: 1, mapdata: { title: boardTitle } }),
				JSON.stringify({ formatversion: 2, mapdata: {} }),
			])('should reject the job for "%s"', async (content) => {
				const { job } = setupJob(content);

				const error = await readBoardError(job);

				expectNotReadable(error);
			});
		});
	});
});
