import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { RuntimeConfigService } from '@infra/runtime-config';
import { Test, type TestingModule } from '@nestjs/testing';
import { FeatureDisabledLoggableException } from '@shared/common/loggable-exception';
import { BOARD_IMPORT_PUBLIC_API_CONFIG_TOKEN, BoardImportPublicApiConfig } from '../board-import.config';
import {
	BoardImportFileRejectedLoggableException,
	BoardImportFileTooLargeLoggableException,
	type BoardImportInput,
	BoardImportLinkInvalidLoggableException,
	BoardImportSourceDisabledLoggableException,
	BoardImportSourceService,
	BoardImportSourceUnknownLoggableException,
} from '../domain';
import { boardImportJobFactory } from '../testing';
import { BoardImportSourceResolver } from './board-import-source-resolver';

describe(BoardImportSourceResolver.name, () => {
	let module: TestingModule;
	let resolver: BoardImportSourceResolver;
	let boardImportSourceService: DeepMocked<BoardImportSourceService>;
	let runtimeConfigService: DeepMocked<RuntimeConfigService>;
	let config: BoardImportPublicApiConfig;

	beforeAll(async () => {
		module = await Test.createTestingModule({
			providers: [
				BoardImportSourceResolver,
				{ provide: BoardImportSourceService, useValue: createMock<BoardImportSourceService>() },
				{ provide: RuntimeConfigService, useValue: createMock<RuntimeConfigService>() },
				{ provide: BOARD_IMPORT_PUBLIC_API_CONFIG_TOKEN, useValue: new BoardImportPublicApiConfig() },
			],
		}).compile();

		resolver = module.get(BoardImportSourceResolver);
		boardImportSourceService = module.get(BoardImportSourceService);
		runtimeConfigService = module.get(RuntimeConfigService);
		config = module.get(BOARD_IMPORT_PUBLIC_API_CONFIG_TOKEN);
	});

	afterAll(async () => {
		await module.close();
	});

	afterEach(() => {
		jest.resetAllMocks();
	});

	const setupLinkInput = () => {
		const link = 'https://source.example/board/1';
		const { source } = boardImportJobFactory.build({ source: { type: 'test-source', link } });
		const input: BoardImportInput = { link };
		const switchKey = 'TEST_SOURCE_ENABLED';

		return { source, input, link, switchKey };
	};

	const setupFileInput = () => {
		const sourceType = 'file-source';
		const content = '{"title":"Test board"}';
		const { source } = boardImportJobFactory.build({ source: { type: sourceType, link: undefined, content } });
		const input: BoardImportInput = { sourceType, content };
		const switchKey = 'FILE_SOURCE_ENABLED';

		return { source, input, sourceType, content, switchKey };
	};

	describe('checkFeatureEnabled', () => {
		describe('when the feature is disabled', () => {
			const setup = () => {
				config.featureBoardImportEnabled = false;
			};

			it('should throw a feature disabled exception', () => {
				setup();

				expect(() => resolver.checkFeatureEnabled()).toThrow(FeatureDisabledLoggableException);
			});
		});

		describe('when the feature is enabled', () => {
			const setup = () => {
				config.featureBoardImportEnabled = true;
			};

			it('should not throw', () => {
				setup();

				expect(() => resolver.checkFeatureEnabled()).not.toThrow();
			});
		});
	});

	describe('resolveEnabledSource', () => {
		describe('when the input is a link and the source is switched on', () => {
			const setup = () => {
				const { source, input, link, switchKey } = setupLinkInput();

				boardImportSourceService.resolveSource.mockReturnValueOnce(source);
				boardImportSourceService.getSwitchKey.mockReturnValueOnce(switchKey);
				runtimeConfigService.getBoolean.mockResolvedValueOnce(true);

				return { source, input, link, switchKey };
			};

			it('should return the source of the link', async () => {
				const { source, input, link } = setup();

				const result = await resolver.resolveEnabledSource(input);

				expect(boardImportSourceService.resolveSource).toHaveBeenCalledWith(link);
				expect(result).toBe(source);
			});

			it('should read the switch of the source', async () => {
				const { source, input, switchKey } = setup();

				await resolver.resolveEnabledSource(input);

				expect(boardImportSourceService.getSwitchKey).toHaveBeenCalledWith(source.type);
				expect(runtimeConfigService.getBoolean).toHaveBeenCalledWith(switchKey);
			});
		});

		describe.each([BoardImportLinkInvalidLoggableException, BoardImportSourceUnknownLoggableException])(
			'when the check of the link throws %p',
			(Exception) => {
				const setup = () => {
					const { input } = setupLinkInput();
					const error = new Exception();

					boardImportSourceService.resolveSource.mockImplementationOnce(() => {
						throw error;
					});

					return { input, error };
				};

				it('should throw the same exception and not read the switch', async () => {
					const { input, error } = setup();

					await expect(resolver.resolveEnabledSource(input)).rejects.toBe(error);

					expect(runtimeConfigService.getBoolean).not.toHaveBeenCalled();
				});
			}
		);

		describe('when the input is a link and the source is switched off', () => {
			const setup = () => {
				const { source, input } = setupLinkInput();

				boardImportSourceService.resolveSource.mockReturnValueOnce(source);
				runtimeConfigService.getBoolean.mockResolvedValueOnce(false);

				return { input };
			};

			it('should throw a source disabled exception', async () => {
				const { input } = setup();

				await expect(resolver.resolveEnabledSource(input)).rejects.toThrow(BoardImportSourceDisabledLoggableException);
			});
		});

		describe('when the switch cannot be read', () => {
			const setup = () => {
				const { source, input } = setupLinkInput();
				const error = new Error('database not available');

				boardImportSourceService.resolveSource.mockReturnValueOnce(source);
				runtimeConfigService.getBoolean.mockRejectedValueOnce(error);

				return { input, error };
			};

			it('should pass the error', async () => {
				const { input, error } = setup();

				await expect(resolver.resolveEnabledSource(input)).rejects.toBe(error);
			});
		});

		describe('when the switch changes between two calls', () => {
			const setup = () => {
				const { source, input } = setupLinkInput();

				boardImportSourceService.resolveSource.mockReturnValueOnce(source).mockReturnValueOnce(source);
				runtimeConfigService.getBoolean.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

				return { input };
			};

			it('should read the switch for each call', async () => {
				const { input } = setup();

				await resolver.resolveEnabledSource(input);
				await expect(resolver.resolveEnabledSource(input)).rejects.toThrow(BoardImportSourceDisabledLoggableException);

				expect(runtimeConfigService.getBoolean).toHaveBeenCalledTimes(2);
			});
		});

		describe('when the input is an export file and the source is switched on', () => {
			const setup = () => {
				const { source, input, sourceType, content, switchKey } = setupFileInput();

				boardImportSourceService.resolveFileSource.mockReturnValueOnce(source);
				boardImportSourceService.getSwitchKey.mockReturnValueOnce(switchKey);
				runtimeConfigService.getBoolean.mockResolvedValueOnce(true);

				return { source, input, sourceType, content, switchKey };
			};

			it('should return the source of the file and check no link', async () => {
				const { source, input, sourceType, content } = setup();

				const result = await resolver.resolveEnabledSource(input);

				expect(boardImportSourceService.resolveFileSource).toHaveBeenCalledWith(sourceType, content);
				expect(boardImportSourceService.resolveSource).not.toHaveBeenCalled();
				expect(result).toBe(source);
			});

			it('should read the switch of the source', async () => {
				const { input, sourceType, switchKey } = setup();

				await resolver.resolveEnabledSource(input);

				expect(boardImportSourceService.getSwitchKey).toHaveBeenCalledWith(sourceType);
				expect(runtimeConfigService.getBoolean).toHaveBeenCalledWith(switchKey);
			});
		});

		describe('when the input is an export file and the source is switched off', () => {
			const setup = () => {
				const { input } = setupFileInput();

				runtimeConfigService.getBoolean.mockResolvedValueOnce(false);

				return { input };
			};

			it('should throw a source disabled exception and not check the content of the file', async () => {
				const { input } = setup();

				await expect(resolver.resolveEnabledSource(input)).rejects.toThrow(BoardImportSourceDisabledLoggableException);

				expect(boardImportSourceService.resolveFileSource).not.toHaveBeenCalled();
			});
		});

		describe.each([
			new BoardImportSourceUnknownLoggableException(),
			new BoardImportFileTooLargeLoggableException('file-source', 1),
			new BoardImportFileRejectedLoggableException({
				type: 'TEST_FILE_REJECTED',
				title: 'Test File Rejected',
				defaultMessage: 'The file is not an export.',
			}),
		])('when the check of the file throws %p', (error) => {
			const setup = () => {
				const { input } = setupFileInput();

				runtimeConfigService.getBoolean.mockResolvedValueOnce(true);
				boardImportSourceService.resolveFileSource.mockImplementationOnce(() => {
					throw error;
				});

				return { input };
			};

			it('should throw the same exception', async () => {
				const { input } = setup();

				await expect(resolver.resolveEnabledSource(input)).rejects.toBe(error);
			});
		});
	});

	describe('checkSourceEnabled', () => {
		describe('when the source is switched on', () => {
			const setup = () => {
				const { sourceType, switchKey } = setupFileInput();

				boardImportSourceService.getSwitchKey.mockReturnValueOnce(switchKey);
				runtimeConfigService.getBoolean.mockResolvedValueOnce(true);

				return { sourceType, switchKey };
			};

			it('should read the switch of the source and not throw', async () => {
				const { sourceType, switchKey } = setup();

				await expect(resolver.checkSourceEnabled(sourceType)).resolves.toBeUndefined();

				expect(boardImportSourceService.getSwitchKey).toHaveBeenCalledWith(sourceType);
				expect(runtimeConfigService.getBoolean).toHaveBeenCalledWith(switchKey);
			});
		});

		describe('when the source is switched off', () => {
			const setup = () => {
				const { sourceType } = setupFileInput();

				runtimeConfigService.getBoolean.mockResolvedValueOnce(false);

				return { sourceType };
			};

			it('should throw a source disabled exception', async () => {
				const { sourceType } = setup();

				await expect(resolver.checkSourceEnabled(sourceType)).rejects.toThrow(
					BoardImportSourceDisabledLoggableException
				);
			});
		});
	});
});
