import {
	type BoardImportJob,
	BoardImportJobLogReason,
	BoardImportJobRejectedError,
	type BoardImportSourceReader,
	BoardImportSourceReaderRegistryService,
	type IntermediateBoard,
} from '@modules/board-import';
import { Injectable } from '@nestjs/common';
import { BOARD_IMPORT_EDUMAPS_SOURCE_TYPE } from '../../board-import-edumaps.constants';
import { mapEdumapsExport } from './edumaps-board';
import { EdumapsExportError, isEdumapsExportError, parseEdumapsExport } from './edumaps-export';

@Injectable()
export class BoardImportEdumapsReaderService implements BoardImportSourceReader {
	public readonly type = BOARD_IMPORT_EDUMAPS_SOURCE_TYPE;

	constructor(boardImportSourceReaderRegistryService: BoardImportSourceReaderRegistryService) {
		boardImportSourceReaderRegistryService.registerReader(this);
	}

	// Rejects with BoardImportJobRejectedError when the job has no content that is an export or when the map is not a
	// pinboard. A new attempt reads the same content.
	public readBoard(job: BoardImportJob): Promise<IntermediateBoard> {
		const { content } = job.source;
		const edumapsExport = content === undefined ? EdumapsExportError.NOT_JSON : parseEdumapsExport(content);
		if (isEdumapsExportError(edumapsExport)) {
			return Promise.reject(new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_NOT_READABLE));
		}

		// An error of the mapping rejects the promise.
		const board = new Promise<IntermediateBoard>((resolve) => {
			resolve(mapEdumapsExport(edumapsExport, job.source));
		});

		return board;
	}
}
