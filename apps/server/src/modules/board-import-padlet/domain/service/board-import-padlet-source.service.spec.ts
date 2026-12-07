import { BoardImportSourceRegistryService } from '@modules/board-import';
import { Test, type TestingModule } from '@nestjs/testing';
import { BOARD_IMPORT_PADLET_CONFIG_TOKEN, BoardImportPadletConfig } from '../../board-import-padlet.config';
import { BOARD_IMPORT_PADLET_SOURCE_TYPE, BOARD_IMPORT_PADLET_SWITCH_KEY } from '../../board-import-padlet.constants';
import { BoardImportPadletSourceService } from './board-import-padlet-source.service';

describe(BoardImportPadletSourceService.name, () => {
	let module: TestingModule;
	let service: BoardImportPadletSourceService;
	let registry: BoardImportSourceRegistryService;
	let config: BoardImportPadletConfig;

	beforeAll(async () => {
		module = await Test.createTestingModule({
			providers: [
				BoardImportPadletSourceService,
				BoardImportSourceRegistryService,
				{ provide: BOARD_IMPORT_PADLET_CONFIG_TOKEN, useValue: new BoardImportPadletConfig() },
			],
		}).compile();

		service = module.get(BoardImportPadletSourceService);
		registry = module.get(BoardImportSourceRegistryService);
		config = module.get(BOARD_IMPORT_PADLET_CONFIG_TOKEN);
	});

	afterAll(async () => {
		await module.close();
	});

	describe('when the service is created', () => {
		it('should register itself as the source Padlet', () => {
			const result = registry.findByType(BOARD_IMPORT_PADLET_SOURCE_TYPE);

			expect(result).toEqual({
				type: service.type,
				boardHosts: service.boardHosts,
				fileHosts: service.fileHosts,
				switchKey: service.switchKey,
			});
		});

		it('should have the switch key of Padlet', () => {
			expect(service.switchKey).toEqual(BOARD_IMPORT_PADLET_SWITCH_KEY);
		});

		it('should have the board hosts of the config', () => {
			expect(service.boardHosts).toEqual(config.boardHosts);
		});

		it('should have the file hosts of the config', () => {
			expect(service.fileHosts).toEqual(config.fileHosts);
		});
	});
});
