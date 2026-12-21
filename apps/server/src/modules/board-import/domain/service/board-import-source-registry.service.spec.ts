import { BOARD_IMPORT_FILE_MAX_SIZE_IN_BYTES, type BoardImportSourceDefinition } from '../interface';
import { BoardImportSourceRegistryService } from './board-import-source-registry.service';

describe(BoardImportSourceRegistryService.name, () => {
	const setup = () => {
		const registry = new BoardImportSourceRegistryService();
		const definition: BoardImportSourceDefinition = {
			type: 'test-source',
			boardHosts: ['source.example'],
			fileHosts: ['files.source.example'],
			switchKey: 'TEST_SOURCE_ENABLED',
		};
		const otherDefinition: BoardImportSourceDefinition = {
			type: 'other-source',
			boardHosts: ['other.example'],
			fileHosts: [],
			switchKey: 'OTHER_SOURCE_ENABLED',
		};

		return { registry, definition, otherDefinition };
	};

	describe('findByType', () => {
		describe('when a source with the type is registered', () => {
			it('should return the definition', () => {
				const { registry, definition } = setup();
				registry.registerSource(definition);

				const result = registry.findByType(definition.type);

				expect(result).toEqual(definition);
			});
		});

		describe('when no source with the type is registered', () => {
			it('should return undefined', () => {
				const { registry, definition, otherDefinition } = setup();
				registry.registerSource(definition);

				const result = registry.findByType(otherDefinition.type);

				expect(result).toBeUndefined();
			});
		});
	});

	describe('getAll', () => {
		describe('when sources are registered', () => {
			it('should return the definitions in the order of the registration', () => {
				const { registry, definition, otherDefinition } = setup();
				registry.registerSource(definition);
				registry.registerSource(otherDefinition);

				const result = registry.getAll();

				expect(result).toEqual([definition, otherDefinition]);
			});
		});
	});

	describe('registerSource', () => {
		describe('when the board hosts are host names and subdomain patterns', () => {
			it('should register the source', () => {
				const { registry, definition } = setup();
				const boardHosts = ['a.example', '*.b.example', 'x-1.sub.c.example'];

				registry.registerSource({ ...definition, boardHosts });

				expect(registry.findByType(definition.type)?.boardHosts).toEqual(boardHosts);
			});
		});

		describe('when a board host is not a host name or a subdomain pattern', () => {
			it.each([
				'',
				'https://source.example',
				'source.example/path',
				'*source.example',
				'foo.*.example',
				'*.*.source.example',
				'Source.example',
				'source.example.',
				'127.0.0.1',
				'localhost',
			])('should throw an error for "%s"', (entry: string) => {
				const { registry, definition } = setup();

				expect(() => registry.registerSource({ ...definition, boardHosts: ['source.example', entry] })).toThrow(
					`"${entry}"`
				);
				expect(registry.findByType(definition.type)).toBeUndefined();
			});
		});

		describe('when a file host is not a host name or a subdomain pattern', () => {
			it.each(['https://files.example', '127.0.0.1', 'localhost'])(
				'should throw an error for "%s"',
				(entry: string) => {
					const { registry, definition } = setup();

					expect(() => registry.registerSource({ ...definition, fileHosts: ['files.example', entry] })).toThrow(
						`"${entry}"`
					);
					expect(registry.findByType(definition.type)).toBeUndefined();
				}
			);
		});

		describe('when a link host of the import file is not a host name or a subdomain pattern', () => {
			it.each(['https://files.example', '127.0.0.1', 'localhost'])(
				'should throw an error for "%s"',
				(entry: string) => {
					const { registry, definition } = setup();
					const importFile = { maxSizeInBytes: 1, linkHosts: ['files.example', entry], check: jest.fn() };

					expect(() => registry.registerSource({ ...definition, importFile })).toThrow(`"${entry}"`);
					expect(registry.findByType(definition.type)).toBeUndefined();
				}
			);
		});

		describe('when the source changes its hosts after the registration', () => {
			it('should keep the registered hosts', () => {
				const { registry, definition } = setup();
				const boardHosts = ['source.example'];
				const fileHosts = ['files.source.example'];
				registry.registerSource({ ...definition, boardHosts, fileHosts });

				boardHosts.push('localhost');
				fileHosts.push('localhost');

				expect(registry.findByType(definition.type)?.boardHosts).toEqual(['source.example']);
				expect(registry.findByType(definition.type)?.fileHosts).toEqual(['files.source.example']);
			});
		});

		describe('when a caller changes the registered definition', () => {
			it('should throw an error', () => {
				const { registry, definition } = setup();
				registry.registerSource(definition);
				const [storedDefinition] = registry.getAll();

				expect(() => Array.prototype.push.call(storedDefinition.boardHosts, 'localhost')).toThrow(TypeError);
				expect(() => Array.prototype.push.call(storedDefinition.fileHosts, 'localhost')).toThrow(TypeError);
				expect(() => Object.assign(storedDefinition, { switchKey: 'OTHER_KEY' })).toThrow(TypeError);
			});
		});

		describe('when the definition has an import file', () => {
			const setupImportFile = () => {
				const { registry, definition } = setup();
				const maxSizeInBytes = 1024;
				const importFile = { maxSizeInBytes, linkHosts: ['files.example'], check: jest.fn<void, [string]>() };
				const content = '{"title":"Test board"}';
				registry.registerSource({ ...definition, importFile });

				return { registry, definition, maxSizeInBytes, importFile, content };
			};

			it('should store the size limit of the import file', () => {
				const { registry, definition, maxSizeInBytes } = setupImportFile();

				const result = registry.findByType(definition.type);

				expect(result?.importFile?.maxSizeInBytes).toEqual(maxSizeInBytes);
			});

			it('should call the check of the source through the stored definition', () => {
				const { registry, definition, importFile, content } = setupImportFile();

				registry.findByType(definition.type)?.importFile?.check(content);

				expect(importFile.check).toHaveBeenCalledTimes(1);
				expect(importFile.check).toHaveBeenCalledWith(content);
			});

			it('should pass the error of the check of the source', () => {
				const { registry, definition, importFile, content } = setupImportFile();
				const error = new Error('not an export');
				importFile.check.mockImplementationOnce(() => {
					throw error;
				});

				expect(() => registry.findByType(definition.type)?.importFile?.check(content)).toThrow(error);
			});

			it('should keep the registered size limit when the source changes it', () => {
				const { registry, definition, maxSizeInBytes, importFile } = setupImportFile();

				importFile.maxSizeInBytes = maxSizeInBytes * 2;

				expect(registry.findByType(definition.type)?.importFile?.maxSizeInBytes).toEqual(maxSizeInBytes);
			});

			it('should throw an error when a caller changes the stored export file', () => {
				const { registry, definition, maxSizeInBytes } = setupImportFile();
				const storedImportFile = registry.findByType(definition.type)?.importFile;

				expect(() => Object.assign(storedImportFile ?? {}, { maxSizeInBytes: maxSizeInBytes * 2 })).toThrow(TypeError);
			});
		});

		describe('when the import file of the definition is larger than the limit of the import API', () => {
			it('should throw an error', () => {
				const { registry, definition } = setup();
				const importFile = { maxSizeInBytes: BOARD_IMPORT_FILE_MAX_SIZE_IN_BYTES + 1, linkHosts: [], check: jest.fn() };

				expect(() => registry.registerSource({ ...definition, importFile })).toThrow();
			});
		});

		describe('when the definition has no import file', () => {
			it('should store the definition without an import file', () => {
				const { registry, definition } = setup();
				registry.registerSource(definition);

				const result = registry.findByType(definition.type);

				expect(result).toBeDefined();
				expect(result?.importFile).toBeUndefined();
			});
		});

		describe('when a source with the same type is registered already', () => {
			it('should throw an error', () => {
				const { registry, definition } = setup();
				registry.registerSource(definition);

				expect(() => registry.registerSource({ ...definition })).toThrow(Error);
			});
		});
	});
});
