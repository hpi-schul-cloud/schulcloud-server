import {
	type BoardImportFileDefinition,
	BoardImportFileRejectedLoggableException,
	type BoardImportSourceDefinition,
	BoardImportSourceRegistryService,
} from '@modules/board-import';
import { Injectable } from '@nestjs/common';
import { type ErrorType } from '@shared/common/error';
import {
	BOARD_IMPORT_EDUMAPS_EXPORT_MAX_SIZE_IN_BYTES,
	BOARD_IMPORT_EDUMAPS_SOURCE_TYPE,
	BOARD_IMPORT_EDUMAPS_SWITCH_KEY,
} from '../../board-import-edumaps.constants';
import { isPinboard } from './edumaps-board';
import { EDUMAPS_FILE_HOSTS } from './edumaps-content';
import { EdumapsExportError, isEdumapsExportError, parseEdumapsExport } from './edumaps-export';

const ERROR_TYPES: Record<EdumapsExportError, ErrorType> = {
	[EdumapsExportError.NOT_JSON]: {
		type: 'BOARD_IMPORT_EDUMAPS_FILE_NOT_JSON',
		title: 'Board Import Edumaps File Not JSON',
		defaultMessage: 'The file is not a JSON file. Use the export file of the Edumap.',
	},
	[EdumapsExportError.FORMAT_VERSION_NOT_SUPPORTED]: {
		type: 'BOARD_IMPORT_EDUMAPS_FORMAT_VERSION_NOT_SUPPORTED',
		title: 'Board Import Edumaps Format Version Not Supported',
		defaultMessage: 'The file is not an Edumaps export of a supported format version.',
	},
	[EdumapsExportError.MAP_TITLE_MISSING]: {
		type: 'BOARD_IMPORT_EDUMAPS_MAP_TITLE_MISSING',
		title: 'Board Import Edumaps Map Title Missing',
		defaultMessage: 'The Edumaps export contains no map with a title.',
	},
};

const MAP_TYPE_NOT_SUPPORTED: ErrorType = {
	type: 'BOARD_IMPORT_EDUMAPS_MAP_TYPE_NOT_SUPPORTED',
	title: 'Board Import Edumaps Map Type Not Supported',
	defaultMessage: 'The Edumap is not a pinboard. Only a pinboard can be imported.',
};

// Edumaps has no share link in the import. The board is not requested from Edumaps, only its files.
@Injectable()
export class BoardImportEdumapsSourceService implements BoardImportSourceDefinition {
	public readonly type = BOARD_IMPORT_EDUMAPS_SOURCE_TYPE;

	public readonly switchKey = BOARD_IMPORT_EDUMAPS_SWITCH_KEY;

	public readonly boardHosts: string[] = [];

	public readonly fileHosts: string[] = [...EDUMAPS_FILE_HOSTS];

	public readonly importFile: BoardImportFileDefinition = {
		maxSizeInBytes: BOARD_IMPORT_EDUMAPS_EXPORT_MAX_SIZE_IN_BYTES,
		check: (content: string): void => {
			const result = parseEdumapsExport(content);
			if (isEdumapsExportError(result)) {
				throw new BoardImportFileRejectedLoggableException(ERROR_TYPES[result]);
			}
			if (!isPinboard(result)) {
				throw new BoardImportFileRejectedLoggableException(MAP_TYPE_NOT_SUPPORTED);
			}
		},
	};

	constructor(boardImportSourceRegistryService: BoardImportSourceRegistryService) {
		boardImportSourceRegistryService.registerSource(this);
	}
}
