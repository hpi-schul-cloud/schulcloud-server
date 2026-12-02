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
import { EdumapsExportError, isEdumapsExportError, parseEdumapsExport } from './edumaps-export';

@Injectable()
export class BoardImportEdumapsReaderService implements BoardImportSourceReader {
	public readonly type = BOARD_IMPORT_EDUMAPS_SOURCE_TYPE;

	constructor(boardImportSourceReaderRegistryService: BoardImportSourceReaderRegistryService) {
		boardImportSourceReaderRegistryService.registerReader(this);
	}

	// Rejects with BoardImportJobRejectedError when the job has no content that is an export. A new attempt reads the
	// same content.
	public readBoard(job: BoardImportJob): Promise<IntermediateBoard> {
		const { content } = job.source;
		const edumapsExport = content === undefined ? EdumapsExportError.NOT_JSON : parseEdumapsExport(content);
		if (isEdumapsExportError(edumapsExport)) {
			return Promise.reject(new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_NOT_READABLE));
		}

		const board: IntermediateBoard = {
			version: 1,
			// The model does not hold the content of the export file.
			source: { type: job.source.type },
			title: edumapsExport.title,
			description: '',
			// TODO: map the paths and boxes of the export to sections and cards as part of SVSDEV-635.
			sections: [],
		};

		return Promise.resolve(board);
	}
}
