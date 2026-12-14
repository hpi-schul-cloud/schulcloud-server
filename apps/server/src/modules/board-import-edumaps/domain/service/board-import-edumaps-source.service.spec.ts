import { BoardImportFileRejectedLoggableException, BoardImportSourceRegistryService } from '@modules/board-import';
import { Test, type TestingModule } from '@nestjs/testing';
import {
	BOARD_IMPORT_EDUMAPS_EXPORT_MAX_SIZE_IN_BYTES,
	BOARD_IMPORT_EDUMAPS_SOURCE_TYPE,
	BOARD_IMPORT_EDUMAPS_SWITCH_KEY,
} from '../../board-import-edumaps.constants';
import { readEdumapsFixture } from '../../testing';
import { BoardImportEdumapsSourceService } from './board-import-edumaps-source.service';

describe(BoardImportEdumapsSourceService.name, () => {
	let module: TestingModule;
	let service: BoardImportEdumapsSourceService;
	let registry: BoardImportSourceRegistryService;

	beforeAll(async () => {
		module = await Test.createTestingModule({
			providers: [BoardImportEdumapsSourceService, BoardImportSourceRegistryService],
		}).compile();

		service = module.get(BoardImportEdumapsSourceService);
		registry = module.get(BoardImportSourceRegistryService);
	});

	afterAll(async () => {
		await module.close();
	});

	const checkError = (content: string): unknown => {
		try {
			service.importFile.check(content);
		} catch (error: unknown) {
			return error;
		}

		return undefined;
	};

	describe('when the service is created', () => {
		const expectedFileHosts = ['www.edumaps.de', 'playout.edumaps.de', 'team.edumaps.de'];

		it('should register itself as the source Edumaps', () => {
			const result = registry.findByType(BOARD_IMPORT_EDUMAPS_SOURCE_TYPE);

			expect(result).toEqual({
				type: BOARD_IMPORT_EDUMAPS_SOURCE_TYPE,
				boardHosts: [],
				fileHosts: expectedFileHosts,
				switchKey: BOARD_IMPORT_EDUMAPS_SWITCH_KEY,
				importFile: {
					maxSizeInBytes: service.importFile.maxSizeInBytes,
					linkHosts: ['edumaps.de', '*.edumaps.de'],
					check: expect.any(Function),
				},
			});
		});

		it('should have the type and the switch key of Edumaps', () => {
			expect(service.type).toEqual(BOARD_IMPORT_EDUMAPS_SOURCE_TYPE);
			expect(service.switchKey).toEqual(BOARD_IMPORT_EDUMAPS_SWITCH_KEY);
		});

		it('should have no board hosts and the file hosts of Edumaps', () => {
			expect(service.boardHosts).toEqual([]);
			expect(service.fileHosts).toEqual(expectedFileHosts);
		});

		it('should limit the export file to 2 MB', () => {
			const twoMegabytes = 2 * 1024 * 1024;

			expect(BOARD_IMPORT_EDUMAPS_EXPORT_MAX_SIZE_IN_BYTES).toEqual(twoMegabytes);
			expect(service.importFile.maxSizeInBytes).toEqual(twoMegabytes);
		});
	});

	describe('importFile.check', () => {
		describe('when the content is an Edumaps export', () => {
			const setup = () => {
				const content = readEdumapsFixture('export-pinboard.json');

				return { content };
			};

			it('should not throw for the sticker wall of the test boards', () => {
				const content = readEdumapsFixture('export-sticker-wall.json');

				expect(() => service.importFile.check(content)).not.toThrow();
			});

			it.each(['1', '2', '3', '4', '17'])('should not throw for the map format %j', (mapformat) => {
				const content = JSON.stringify({ formatversion: 3, mapdata: { title: 'Map', mapformat } });

				expect(() => service.importFile.check(content)).not.toThrow();
			});

			it('should not throw', () => {
				const { content } = setup();

				expect(() => service.importFile.check(content)).not.toThrow();
			});

			it('should not throw through the registered definition', () => {
				const { content } = setup();

				expect(() => registry.findByType(BOARD_IMPORT_EDUMAPS_SOURCE_TYPE)?.importFile?.check(content)).not.toThrow();
			});
		});

		describe('when the content is not an Edumaps export', () => {
			const secret = 'secret-content';

			it.each([
				{ content: `not json ${secret}`, type: 'BOARD_IMPORT_EDUMAPS_FILE_NOT_JSON' },
				{ content: JSON.stringify([secret]), type: 'BOARD_IMPORT_EDUMAPS_FORMAT_VERSION_NOT_SUPPORTED' },
				{
					content: JSON.stringify({ formatversion: 1, mapdata: { title: secret } }),
					type: 'BOARD_IMPORT_EDUMAPS_FORMAT_VERSION_NOT_SUPPORTED',
				},
				{
					content: JSON.stringify({ mapdata: { title: secret } }),
					type: 'BOARD_IMPORT_EDUMAPS_FORMAT_VERSION_NOT_SUPPORTED',
				},
				{
					content: JSON.stringify({ formatversion: 2, secret }),
					type: 'BOARD_IMPORT_EDUMAPS_MAP_TITLE_MISSING',
				},
				{
					content: JSON.stringify({ formatversion: 2, mapdata: { title: '', subtitle: secret } }),
					type: 'BOARD_IMPORT_EDUMAPS_MAP_TITLE_MISSING',
				},
			])('should throw a file rejected exception with the type $type for "$content"', ({ content, type }) => {
				const error = checkError(content);

				expect(error).toBeInstanceOf(BoardImportFileRejectedLoggableException);
				expect(error).toHaveProperty('type', type);
				expect(error).toHaveProperty('message', expect.not.stringContaining(secret));
			});

			it('should give a message without a format version number for an unsupported format version', () => {
				const error = checkError(JSON.stringify({ formatversion: 1, mapdata: { title: 'Map' } }));

				expect(error).toHaveProperty('message', 'The file is not an Edumaps export of a supported format version.');
			});

			it('should throw the same exception through the registered definition', () => {
				const definition = registry.findByType(BOARD_IMPORT_EDUMAPS_SOURCE_TYPE);

				expect(() => definition?.importFile?.check('not json')).toThrow(BoardImportFileRejectedLoggableException);
			});
		});
	});
});
