import { type BoardImportSourceDefinition, BoardImportSourceRegistryService } from '@modules/board-import';
import { Inject, Injectable } from '@nestjs/common';
import { BOARD_IMPORT_PADLET_CONFIG_TOKEN, BoardImportPadletConfig } from '../../board-import-padlet.config';
import { BOARD_IMPORT_PADLET_SOURCE_TYPE, BOARD_IMPORT_PADLET_SWITCH_KEY } from '../../board-import-padlet.constants';

@Injectable()
export class BoardImportPadletSourceService implements BoardImportSourceDefinition {
	public readonly type = BOARD_IMPORT_PADLET_SOURCE_TYPE;

	public readonly switchKey = BOARD_IMPORT_PADLET_SWITCH_KEY;

	public readonly boardHosts: string[];

	// The import reads no files of a Padlet.
	public readonly fileHosts: string[] = [];

	constructor(
		@Inject(BOARD_IMPORT_PADLET_CONFIG_TOKEN) config: BoardImportPadletConfig,
		boardImportSourceRegistryService: BoardImportSourceRegistryService
	) {
		this.boardHosts = config.boardHosts;
		boardImportSourceRegistryService.registerSource(this);
	}
}
