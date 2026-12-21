import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { Test, type TestingModule } from '@nestjs/testing';
import { FeatureDisabledLoggableException } from '@shared/common/loggable-exception';
import { ObjectId } from '@mikro-orm/mongodb';
import {
	BoardImportLinkInvalidLoggableException,
	BoardImportSourceCheckLimitReachedLoggableException,
	BoardImportSourceCheckLimitService,
	type BoardImportSourceCheckResult,
	BoardImportSourceCheckService,
	BoardImportSourceCheckStatus,
	BoardImportSourceDisabledLoggableException,
	BoardImportSourceService,
} from '../domain';
import { BoardImportSourceCheckUc } from './board-import-source-check.uc';
import { BoardImportSourceResolver } from './board-import-source-resolver';

describe(BoardImportSourceCheckUc.name, () => {
	let module: TestingModule;
	let uc: BoardImportSourceCheckUc;
	let resolver: DeepMocked<BoardImportSourceResolver>;
	let sourceService: DeepMocked<BoardImportSourceService>;
	let checkService: DeepMocked<BoardImportSourceCheckService>;
	let limitService: DeepMocked<BoardImportSourceCheckLimitService>;
	const { signal } = new AbortController();

	beforeAll(async () => {
		module = await Test.createTestingModule({
			providers: [
				BoardImportSourceCheckUc,
				{ provide: BoardImportSourceResolver, useValue: createMock<BoardImportSourceResolver>() },
				{ provide: BoardImportSourceService, useValue: createMock<BoardImportSourceService>() },
				{ provide: BoardImportSourceCheckService, useValue: createMock<BoardImportSourceCheckService>() },
				{ provide: BoardImportSourceCheckLimitService, useValue: createMock<BoardImportSourceCheckLimitService>() },
			],
		}).compile();

		uc = module.get(BoardImportSourceCheckUc);
		resolver = module.get(BoardImportSourceResolver);
		sourceService = module.get(BoardImportSourceService);
		checkService = module.get(BoardImportSourceCheckService);
		limitService = module.get(BoardImportSourceCheckLimitService);
	});

	afterAll(async () => {
		await module.close();
	});

	afterEach(() => {
		jest.resetAllMocks();
	});

	describe('checkSource', () => {
		describe('when the feature is disabled', () => {
			const setup = () => {
				const error = new FeatureDisabledLoggableException('FEATURE_BOARD_IMPORT_ENABLED');
				resolver.checkFeatureEnabled.mockImplementationOnce(() => {
					throw error;
				});

				return { userId: new ObjectId().toHexString(), input: { link: 'https://www.taskcards.de/#/board/a' }, error };
			};

			it('should throw the error and make no check', async () => {
				const { userId, input, error } = setup();

				await expect(uc.checkSource(userId, input, signal)).rejects.toThrow(error);

				expect(resolver.resolveEnabledSource).not.toHaveBeenCalled();
				expect(limitService.startCheck).not.toHaveBeenCalled();
				expect(checkService.check).not.toHaveBeenCalled();
			});
		});

		describe('when the link is the link of a source that accepts only a file', () => {
			const setup = () => {
				const sourceType = 'edumaps';
				const expected: BoardImportSourceCheckResult = {
					sourceType,
					status: BoardImportSourceCheckStatus.FILE_REQUIRED,
				};
				sourceService.findFileSourceOfLink.mockReturnValueOnce(sourceType);
				checkService.fileRequired.mockReturnValueOnce(expected);

				return {
					userId: new ObjectId().toHexString(),
					input: { link: 'https://www.edumaps.de/m/a' },
					sourceType,
					expected,
				};
			};

			it('should check the switch of the file source', async () => {
				const { userId, input, sourceType } = setup();

				await uc.checkSource(userId, input, signal);

				expect(resolver.checkSourceEnabled).toHaveBeenCalledWith(sourceType);
			});

			it('should return the counted status FILE_REQUIRED', async () => {
				const { userId, input, sourceType, expected } = setup();

				const result = await uc.checkSource(userId, input, signal);

				expect(checkService.fileRequired).toHaveBeenCalledWith(sourceType);
				expect(result).toEqual(expected);
			});

			it('should not resolve the source, count the check against the limit or read the source', async () => {
				const { userId, input } = setup();

				await uc.checkSource(userId, input, signal);

				expect(resolver.resolveEnabledSource).not.toHaveBeenCalled();
				expect(limitService.startCheck).not.toHaveBeenCalled();
				expect(checkService.check).not.toHaveBeenCalled();
			});
		});

		describe('when the link is the link of a file source that is switched off', () => {
			const setup = () => {
				const sourceType = 'edumaps';
				const error = new BoardImportSourceDisabledLoggableException(sourceType);
				sourceService.findFileSourceOfLink.mockReturnValueOnce(sourceType);
				resolver.checkSourceEnabled.mockRejectedValueOnce(error);

				return { userId: new ObjectId().toHexString(), input: { link: 'https://www.edumaps.de/m/a' }, error };
			};

			it('should throw the error without the status FILE_REQUIRED', async () => {
				const { userId, input, error } = setup();

				await expect(uc.checkSource(userId, input, signal)).rejects.toThrow(error);

				expect(checkService.fileRequired).not.toHaveBeenCalled();
				expect(limitService.startCheck).not.toHaveBeenCalled();
			});
		});

		describe('when the resolver rejects the input', () => {
			const setup = () => {
				const error = new BoardImportLinkInvalidLoggableException();
				sourceService.findFileSourceOfLink.mockReturnValueOnce(undefined);
				resolver.resolveEnabledSource.mockRejectedValueOnce(error);

				return { userId: new ObjectId().toHexString(), input: { link: 'https://127.0.0.1/a' }, error };
			};

			it('should throw the error without count of the check', async () => {
				const { userId, input, error } = setup();

				await expect(uc.checkSource(userId, input, signal)).rejects.toThrow(error);

				expect(limitService.startCheck).not.toHaveBeenCalled();
				expect(checkService.check).not.toHaveBeenCalled();
			});
		});

		describe('when the user reached the limit', () => {
			const setup = () => {
				const userId = new ObjectId().toHexString();
				const error = new BoardImportSourceCheckLimitReachedLoggableException(userId);
				sourceService.findFileSourceOfLink.mockReturnValueOnce(undefined);
				resolver.resolveEnabledSource.mockResolvedValueOnce({ type: 'taskcards', link: 'https://www.taskcards.de/a' });
				limitService.startCheck.mockImplementationOnce(() => {
					throw error;
				});

				return { userId, input: { link: 'https://www.taskcards.de/a' }, error };
			};

			it('should throw the error and not read the source', async () => {
				const { userId, input, error } = setup();

				await expect(uc.checkSource(userId, input, signal)).rejects.toThrow(error);

				expect(checkService.check).not.toHaveBeenCalled();
			});
		});

		describe('when the source is readable', () => {
			const setup = () => {
				const userId = new ObjectId().toHexString();
				const source = { type: 'taskcards', link: 'https://www.taskcards.de/a' };
				const expected: BoardImportSourceCheckResult = {
					sourceType: source.type,
					status: BoardImportSourceCheckStatus.READABLE,
					board: { title: 'Board', sectionCount: 1, cardCount: 2 },
				};
				const endCheck = jest.fn();
				sourceService.findFileSourceOfLink.mockReturnValueOnce(undefined);
				resolver.resolveEnabledSource.mockResolvedValueOnce(source);
				limitService.startCheck.mockReturnValueOnce(endCheck);
				checkService.check.mockResolvedValueOnce(expected);

				return { userId, input: { link: source.link }, source, expected, endCheck };
			};

			it('should check the feature, then resolve, count and read in this order', async () => {
				const userId = new ObjectId().toHexString();
				const input = { link: 'https://www.taskcards.de/a' };
				const order: string[] = [];
				resolver.checkFeatureEnabled.mockImplementationOnce(() => order.push('feature'));
				sourceService.findFileSourceOfLink.mockImplementationOnce(() => {
					order.push('file-link');

					return undefined;
				});
				resolver.resolveEnabledSource.mockImplementationOnce(() => {
					order.push('resolve');

					return Promise.resolve({ type: 'taskcards', link: 'https://www.taskcards.de/a' });
				});
				limitService.startCheck.mockImplementationOnce(() => {
					order.push('limit');

					return jest.fn();
				});
				checkService.check.mockImplementationOnce(() => {
					order.push('check');

					return Promise.resolve({ sourceType: 'taskcards', status: BoardImportSourceCheckStatus.READABLE });
				});

				await uc.checkSource(userId, input, signal);

				expect(order).toEqual(['feature', 'file-link', 'resolve', 'limit', 'check']);
			});

			it('should count the check for the user and return the result', async () => {
				const { userId, input, source, expected } = setup();

				const result = await uc.checkSource(userId, input, signal);

				expect(limitService.startCheck).toHaveBeenCalledWith(userId);
				expect(checkService.check).toHaveBeenCalledWith(source, signal);
				expect(result).toEqual(expected);
			});

			it('should end the check of the user after the read', async () => {
				const { userId, input, endCheck } = setup();
				checkService.check.mockReset();
				checkService.check.mockImplementationOnce(() => {
					expect(endCheck).not.toHaveBeenCalled();

					return Promise.resolve({ sourceType: 'taskcards', status: BoardImportSourceCheckStatus.READABLE });
				});

				await uc.checkSource(userId, input, signal);

				expect(endCheck).toHaveBeenCalledTimes(1);
			});
		});

		describe('when the input is a file', () => {
			const setup = () => {
				const source = { type: 'edumaps', content: '{}' };
				limitService.startCheck.mockReturnValueOnce(jest.fn());
				resolver.resolveEnabledSource.mockResolvedValueOnce(source);
				checkService.check.mockResolvedValueOnce({
					sourceType: source.type,
					status: BoardImportSourceCheckStatus.READABLE,
				});

				return { userId: new ObjectId().toHexString(), input: { sourceType: source.type, content: source.content } };
			};

			it('should not look for a file source of a link', async () => {
				const { userId, input } = setup();

				await uc.checkSource(userId, input, signal);

				expect(sourceService.findFileSourceOfLink).not.toHaveBeenCalled();
				expect(checkService.check).toHaveBeenCalled();
			});

			it('should count the check against the limit of the user', async () => {
				const { userId, input } = setup();

				await uc.checkSource(userId, input, signal);

				expect(limitService.startCheck).toHaveBeenCalledWith(userId);
			});

			it('should check the feature, then count, resolve and read in this order', async () => {
				const userId = new ObjectId().toHexString();
				const input = { sourceType: 'edumaps', content: '{}' };
				const order: string[] = [];
				resolver.checkFeatureEnabled.mockImplementationOnce(() => order.push('feature'));
				limitService.startCheck.mockImplementationOnce(() => {
					order.push('limit');

					return jest.fn();
				});
				resolver.resolveEnabledSource.mockImplementationOnce(() => {
					order.push('resolve');

					return Promise.resolve({ type: 'edumaps', content: '{}' });
				});
				checkService.check.mockImplementationOnce(() => {
					order.push('check');

					return Promise.resolve({ sourceType: 'edumaps', status: BoardImportSourceCheckStatus.READABLE });
				});

				await uc.checkSource(userId, input, signal);

				expect(order).toEqual(['feature', 'limit', 'resolve', 'check']);
			});
		});

		describe('when the resolver rejects the file', () => {
			const setup = () => {
				const error = new BoardImportSourceDisabledLoggableException('edumaps');
				const endCheck = jest.fn();
				limitService.startCheck.mockReturnValueOnce(endCheck);
				resolver.resolveEnabledSource.mockRejectedValueOnce(error);

				return {
					userId: new ObjectId().toHexString(),
					input: { sourceType: 'edumaps', content: '{}' },
					error,
					endCheck,
				};
			};

			it('should throw the error and end the check of the user', async () => {
				const { userId, input, error, endCheck } = setup();

				await expect(uc.checkSource(userId, input, signal)).rejects.toThrow(error);

				expect(endCheck).toHaveBeenCalledTimes(1);
			});
		});

		describe('when the user reached the limit and the input is a file', () => {
			const setup = () => {
				const userId = new ObjectId().toHexString();
				const error = new BoardImportSourceCheckLimitReachedLoggableException(userId);
				limitService.startCheck.mockImplementationOnce(() => {
					throw error;
				});

				return { userId, input: { sourceType: 'edumaps', content: '{}' }, error };
			};

			it('should throw the error and not resolve or read the file', async () => {
				const { userId, input, error } = setup();

				await expect(uc.checkSource(userId, input, signal)).rejects.toThrow(error);

				expect(resolver.resolveEnabledSource).not.toHaveBeenCalled();
				expect(checkService.check).not.toHaveBeenCalled();
			});
		});
	});
});
