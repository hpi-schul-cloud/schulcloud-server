import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { Logger } from '@infra/logger';
import { Test, type TestingModule } from '@nestjs/testing';
import { BOARD_IMPORT_SOURCE_CHECK_CONFIG_TOKEN, BoardImportSourceCheckConfig } from '../../board-import.config';
import { BoardImportSourceCheckMetricsService } from '../../metrics/board-import-source-check-metrics.service';
import { BoardImportJobRejectedError, BoardImportSourceTemporaryError } from '../error';
import { type BoardImportSourceReader } from '../interface';
import {
	BoardImportJobLogReason,
	type BoardImportSource,
	type BoardImportSourceSummary,
	BoardImportSourceCheckStatus,
} from '../type';
import { BoardImportSourceCheckService } from './board-import-source-check.service';
import { BoardImportSourceReaderRegistryService } from './board-import-source-reader-registry.service';

describe(BoardImportSourceCheckService.name, () => {
	let module: TestingModule;
	let service: BoardImportSourceCheckService;
	let readerRegistry: DeepMocked<BoardImportSourceReaderRegistryService>;
	let metrics: DeepMocked<BoardImportSourceCheckMetricsService>;
	let logger: DeepMocked<Logger>;
	const config = new BoardImportSourceCheckConfig();

	beforeAll(async () => {
		module = await Test.createTestingModule({
			providers: [
				BoardImportSourceCheckService,
				{
					provide: BoardImportSourceReaderRegistryService,
					useValue: createMock<BoardImportSourceReaderRegistryService>(),
				},
				{ provide: BoardImportSourceCheckMetricsService, useValue: createMock<BoardImportSourceCheckMetricsService>() },
				{ provide: Logger, useValue: createMock<Logger>() },
				{ provide: BOARD_IMPORT_SOURCE_CHECK_CONFIG_TOKEN, useValue: config },
			],
		}).compile();

		service = module.get(BoardImportSourceCheckService);
		readerRegistry = module.get(BoardImportSourceReaderRegistryService);
		metrics = module.get(BoardImportSourceCheckMetricsService);
		logger = module.get(Logger);
	});

	afterAll(async () => {
		await module.close();
	});

	afterEach(() => {
		jest.resetAllMocks();
		jest.useRealTimers();
	});

	const setup = () => {
		const linkSource: BoardImportSource = { type: 'test-source', link: 'https://source.example/board/1' };
		const fileSource: BoardImportSource = { type: 'file-source', content: '{}' };
		const summary: BoardImportSourceSummary = { title: 'Board title', sectionCount: 3, cardCount: 7 };
		const reader = createMock<BoardImportSourceReader>();
		readerRegistry.findByType.mockReturnValueOnce(reader);

		return { linkSource, fileSource, summary, reader };
	};

	describe('check', () => {
		describe('when the reader returns a summary', () => {
			it('should return the summary of the reader', async () => {
				const { linkSource, summary, reader } = setup();
				reader.readSummary.mockResolvedValueOnce(summary);

				const result = await service.check(linkSource, new AbortController().signal);

				expect(result).toEqual({
					sourceType: linkSource.type,
					status: BoardImportSourceCheckStatus.READABLE,
					board: summary,
				});
			});

			it('should count the check', async () => {
				const { linkSource, summary, reader } = setup();
				reader.readSummary.mockResolvedValueOnce(summary);

				await service.check(linkSource, new AbortController().signal);

				expect(metrics.countCheck).toHaveBeenCalledWith(
					linkSource.type,
					BoardImportSourceCheckStatus.READABLE,
					expect.any(Number)
				);
			});

			it('should not log', async () => {
				const { linkSource, summary, reader } = setup();
				reader.readSummary.mockResolvedValueOnce(summary);

				await service.check(linkSource, new AbortController().signal);

				expect(logger.info).not.toHaveBeenCalled();
			});
		});

		describe('when the reader rejects with the reason "source link not a board"', () => {
			it('should return LINK_NOT_A_BOARD', async () => {
				const { linkSource, reader } = setup();
				reader.readSummary.mockRejectedValueOnce(
					new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_LINK_NOT_A_BOARD)
				);

				const result = await service.check(linkSource, new AbortController().signal);

				expect(result).toEqual({ sourceType: linkSource.type, status: BoardImportSourceCheckStatus.LINK_NOT_A_BOARD });
			});
		});

		describe('when the reader rejects with the reason "source not readable" for a link', () => {
			it('should return BOARD_NOT_SHARED', async () => {
				const { linkSource, reader } = setup();
				reader.readSummary.mockRejectedValueOnce(
					new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_NOT_READABLE)
				);

				const result = await service.check(linkSource, new AbortController().signal);

				expect(result).toEqual({ sourceType: linkSource.type, status: BoardImportSourceCheckStatus.BOARD_NOT_SHARED });
			});
		});

		describe('when the reader rejects with the reason "source not readable" for a content', () => {
			it('should return NOT_CHECKED', async () => {
				const { fileSource, reader } = setup();
				reader.readSummary.mockRejectedValueOnce(
					new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_NOT_READABLE)
				);

				const result = await service.check(fileSource, new AbortController().signal);

				expect(result).toEqual({ sourceType: fileSource.type, status: BoardImportSourceCheckStatus.NOT_CHECKED });
			});
		});

		describe('when the reader rejects with the reason "board type not supported"', () => {
			it('should return BOARD_TYPE_NOT_SUPPORTED', async () => {
				const { linkSource, reader } = setup();
				reader.readSummary.mockRejectedValueOnce(
					new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_BOARD_TYPE_NOT_SUPPORTED)
				);

				const result = await service.check(linkSource, new AbortController().signal);

				expect(result).toEqual({
					sourceType: linkSource.type,
					status: BoardImportSourceCheckStatus.BOARD_TYPE_NOT_SUPPORTED,
				});
			});
		});

		describe('when the checked client rejects a redirect target', () => {
			it('should return BOARD_NOT_SHARED', async () => {
				const { linkSource, reader } = setup();
				reader.readSummary.mockRejectedValueOnce(
					new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_LINK_REJECTED)
				);

				const result = await service.check(linkSource, new AbortController().signal);

				expect(result).toEqual({ sourceType: linkSource.type, status: BoardImportSourceCheckStatus.BOARD_NOT_SHARED });
			});
		});

		describe('when the reader rejects with the reason "too many redirects"', () => {
			it('should return BOARD_NOT_SHARED', async () => {
				const { linkSource, reader } = setup();
				reader.readSummary.mockRejectedValueOnce(
					new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_TOO_MANY_REDIRECTS)
				);

				const result = await service.check(linkSource, new AbortController().signal);

				expect(result).toEqual({ sourceType: linkSource.type, status: BoardImportSourceCheckStatus.BOARD_NOT_SHARED });
			});
		});

		describe('when the reader rejects with another reason', () => {
			it.each([BoardImportJobLogReason.SOURCE_RESPONSE_TOO_LARGE, BoardImportJobLogReason.SOURCE_UNKNOWN])(
				'should return NOT_CHECKED and log the reason "%s"',
				async (reason) => {
					const { linkSource, reader } = setup();
					reader.readSummary.mockRejectedValueOnce(new BoardImportJobRejectedError(reason));

					const result = await service.check(linkSource, new AbortController().signal);

					expect(result).toEqual({ sourceType: linkSource.type, status: BoardImportSourceCheckStatus.NOT_CHECKED });
					expect(logger.info).toHaveBeenCalledWith('Source check not finished', {
						sourceType: linkSource.type,
						reason,
					});
				}
			);
		});

		describe('when the reader rejects with a temporary error', () => {
			it('should return NOT_CHECKED and log the name of the error class', async () => {
				const { linkSource, reader } = setup();
				reader.readSummary.mockRejectedValueOnce(new BoardImportSourceTemporaryError('source unreachable'));

				const result = await service.check(linkSource, new AbortController().signal);

				expect(result).toEqual({ sourceType: linkSource.type, status: BoardImportSourceCheckStatus.NOT_CHECKED });
				expect(logger.info).toHaveBeenCalledWith('Source check not finished', {
					sourceType: linkSource.type,
					reason: BoardImportSourceTemporaryError.name,
				});
			});
		});

		describe('when the reader rejects with another error', () => {
			it('should return NOT_CHECKED and not log the message of the error', async () => {
				const { linkSource, reader } = setup();
				reader.readSummary.mockRejectedValueOnce(new Error('https://source.example/board/1 failed'));

				const result = await service.check(linkSource, new AbortController().signal);

				expect(result).toEqual({ sourceType: linkSource.type, status: BoardImportSourceCheckStatus.NOT_CHECKED });
				expect(logger.info).toHaveBeenCalledWith('Source check not finished', {
					sourceType: linkSource.type,
					reason: Error.name,
				});
			});
		});

		describe('when the reader settles before the time limit', () => {
			it('should leave no timer after a summary', async () => {
				jest.useFakeTimers();
				const { linkSource, summary, reader } = setup();
				reader.readSummary.mockResolvedValueOnce(summary);

				await service.check(linkSource, new AbortController().signal);

				expect(jest.getTimerCount()).toEqual(0);
			});

			it('should leave no timer after a rejection', async () => {
				jest.useFakeTimers();
				const { linkSource, reader } = setup();
				reader.readSummary.mockRejectedValueOnce(new Error('failed'));

				await service.check(linkSource, new AbortController().signal);

				expect(jest.getTimerCount()).toEqual(0);
			});
		});

		describe('when the metrics fail', () => {
			it('should return NOT_CHECKED', async () => {
				const { linkSource, summary, reader } = setup();
				reader.readSummary.mockResolvedValueOnce(summary);
				metrics.countCheck.mockImplementationOnce(() => {
					throw new Error('metrics failed');
				});

				const result = await service.check(linkSource, new AbortController().signal);

				expect(result).toEqual({ sourceType: linkSource.type, status: BoardImportSourceCheckStatus.NOT_CHECKED });
			});
		});

		describe('when no reader exists for the type', () => {
			it('should return NOT_CHECKED', async () => {
				const { linkSource } = setup();
				readerRegistry.findByType.mockReset();
				readerRegistry.findByType.mockReturnValueOnce(undefined);

				const result = await service.check(linkSource, new AbortController().signal);

				expect(result).toEqual({ sourceType: linkSource.type, status: BoardImportSourceCheckStatus.NOT_CHECKED });
			});
		});

		describe('when the caller stops the check', () => {
			const setupStop = () => {
				const data = setup();
				const caller = new AbortController();
				let readerSignal: AbortSignal | undefined;
				data.reader.readSummary.mockImplementationOnce(
					(_source, signal) =>
						new Promise<BoardImportSourceSummary>(() => {
							readerSignal = signal;
						})
				);

				return { ...data, caller, getReaderSignal: () => readerSignal };
			};

			it('should abort the reader and return NOT_CHECKED with the log reason caller-stopped', async () => {
				const { linkSource, caller, getReaderSignal } = setupStop();

				const promise = service.check(linkSource, caller.signal);
				caller.abort();
				const result = await promise;

				expect(getReaderSignal()?.aborted).toBe(true);
				expect(result).toEqual({ sourceType: linkSource.type, status: BoardImportSourceCheckStatus.NOT_CHECKED });
				expect(logger.info).toHaveBeenCalledWith('Source check not finished', {
					sourceType: linkSource.type,
					reason: 'caller-stopped',
				});
			});

			it('should not count the check', async () => {
				const { linkSource, caller } = setupStop();

				const promise = service.check(linkSource, caller.signal);
				caller.abort();
				await promise;

				expect(metrics.countCheck).not.toHaveBeenCalled();
			});

			it('should leave no timer', async () => {
				jest.useFakeTimers();
				const { linkSource, caller } = setupStop();

				const promise = service.check(linkSource, caller.signal);
				caller.abort();
				await promise;

				expect(jest.getTimerCount()).toEqual(0);
			});

			it('should return NOT_CHECKED when the caller stopped before the start', async () => {
				const { linkSource, caller } = setupStop();
				caller.abort();

				const result = await service.check(linkSource, caller.signal);

				expect(result).toEqual({ sourceType: linkSource.type, status: BoardImportSourceCheckStatus.NOT_CHECKED });
			});
		});

		describe('when the reader does not answer in the time limit', () => {
			const setupTimeout = () => {
				jest.useFakeTimers();
				const data = setup();
				let signal: AbortSignal | undefined;
				data.reader.readSummary.mockImplementationOnce(
					(_source, readerSignal) =>
						new Promise<BoardImportSourceSummary>(() => {
							signal = readerSignal;
						})
				);

				return { ...data, getSignal: () => signal };
			};

			it('should return NOT_CHECKED', async () => {
				const { linkSource } = setupTimeout();

				const promise = service.check(linkSource, new AbortController().signal);
				await jest.advanceTimersByTimeAsync(config.timeoutInSeconds * 1000);
				const result = await promise;

				expect(result).toEqual({ sourceType: linkSource.type, status: BoardImportSourceCheckStatus.NOT_CHECKED });
			});

			it('should return NOT_CHECKED with the log reason time-limit when the reader rejects at the abort with a reason', async () => {
				jest.useFakeTimers();
				const { linkSource, reader } = setup();
				reader.readSummary.mockImplementationOnce(
					(_source, signal) =>
						new Promise<BoardImportSourceSummary>((_resolve, reject) => {
							signal.addEventListener('abort', () =>
								reject(new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_NOT_READABLE))
							);
						})
				);

				const promise = service.check(linkSource, new AbortController().signal);
				await jest.advanceTimersByTimeAsync(config.timeoutInSeconds * 1000);
				const result = await promise;

				expect(result).toEqual({ sourceType: linkSource.type, status: BoardImportSourceCheckStatus.NOT_CHECKED });
				expect(logger.info).toHaveBeenCalledWith('Source check not finished', {
					sourceType: linkSource.type,
					reason: 'time-limit',
				});
			});

			it('should cause no unhandled rejection when the reader rejects after the time limit', async () => {
				jest.useFakeTimers();
				const { linkSource, reader } = setup();
				let rejectReader: (error: Error) => void = () => {};
				reader.readSummary.mockImplementationOnce(
					() =>
						new Promise<BoardImportSourceSummary>((_resolve, reject) => {
							rejectReader = reject;
						})
				);
				const onUnhandled = jest.fn();
				process.on('unhandledRejection', onUnhandled);

				const promise = service.check(linkSource, new AbortController().signal);
				await jest.advanceTimersByTimeAsync(config.timeoutInSeconds * 1000);
				await promise;
				rejectReader(new Error('late'));
				jest.useRealTimers();
				await new Promise((resolve) => {
					setImmediate(resolve);
				});
				process.off('unhandledRejection', onUnhandled);

				expect(onUnhandled).not.toHaveBeenCalled();
			});

			it('should abort the signal of the reader', async () => {
				const { linkSource, getSignal } = setupTimeout();

				const promise = service.check(linkSource, new AbortController().signal);
				expect(getSignal()?.aborted).toBe(false);
				await jest.advanceTimersByTimeAsync(config.timeoutInSeconds * 1000);
				await promise;

				expect(getSignal()?.aborted).toBe(true);
			});
		});
	});

	describe('fileRequired', () => {
		const setupFileRequired = () => {
			const sourceType = 'file-source';

			return { sourceType };
		};

		it('should return the status FILE_REQUIRED for the source', () => {
			const { sourceType } = setupFileRequired();

			const result = service.fileRequired(sourceType);

			expect(result).toEqual({ sourceType, status: BoardImportSourceCheckStatus.FILE_REQUIRED });
		});

		it('should count the status without a duration', () => {
			const { sourceType } = setupFileRequired();

			service.fileRequired(sourceType);

			expect(metrics.countStatus).toHaveBeenCalledWith(sourceType, BoardImportSourceCheckStatus.FILE_REQUIRED);
			expect(metrics.countCheck).not.toHaveBeenCalled();
		});
	});
});
