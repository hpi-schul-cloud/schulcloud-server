import {
	type BoardImportJob,
	BoardImportJobLogReason,
	BoardImportJobRejectedError,
	BoardImportSourceHttpClientService,
	type BoardImportSource,
	type BoardImportSourceReader,
	BoardImportSourceReaderRegistryService,
	BoardImportSourceRegistryService,
	type BoardImportSourceSummary,
	type IntermediateBoard,
	IntermediateElementType,
	toJsonObjects,
} from '@modules/board-import';
import { HttpStatus, Injectable } from '@nestjs/common';
import { BOARD_IMPORT_EDUMAPS_SOURCE_TYPE } from '../../board-import-edumaps.constants';
import { countEdumapsSections, mapEdumapsExport } from './edumaps-board';
import { isEdumapsPlayerLink } from './edumaps-content';
import { type EdumapsExport, EdumapsExportError, isEdumapsExportError, parseEdumapsExport } from './edumaps-export';
import { EDUMAPS_PLAYER_PAGE_MAX_SIZE_IN_BYTES, findEdumapsMediaFileAddress } from './edumaps-player-page';
import { EDUMAPS_SOURCE_DEFINITION } from './edumaps-source-definition';

const STATUS_OK: number = HttpStatus.OK;

@Injectable()
export class BoardImportEdumapsReaderService implements BoardImportSourceReader {
	public readonly type = BOARD_IMPORT_EDUMAPS_SOURCE_TYPE;

	constructor(
		private readonly httpClient: BoardImportSourceHttpClientService,
		boardImportSourceReaderRegistryService: BoardImportSourceReaderRegistryService,
		boardImportSourceRegistryService: BoardImportSourceRegistryService
	) {
		boardImportSourceRegistryService.registerSource(EDUMAPS_SOURCE_DEFINITION);
		boardImportSourceReaderRegistryService.registerReader(this);
	}

	// Rejects with BoardImportJobRejectedError when the job has no content that is an export, and with another error
	// when a request for a player page fails and a new attempt can help.
	public async readBoard(job: BoardImportJob, signal: AbortSignal): Promise<IntermediateBoard> {
		const edumapsExport = this.parseExport(job.source);

		const board = mapEdumapsExport(edumapsExport, job.source);
		await this.replacePlayerPages(board, signal);

		return board;
	}

	// Rejects like readBoard. The summary needs no request, because the export holds all of it.
	public async readSummary(source: BoardImportSource, _signal: AbortSignal): Promise<BoardImportSourceSummary> {
		const summary = await Promise.resolve(this.summarize(source));

		return summary;
	}

	private summarize(source: BoardImportSource): BoardImportSourceSummary {
		const edumapsExport = this.parseExport(source);
		const { title, paths } = edumapsExport;
		const summary: BoardImportSourceSummary = {
			title,
			sectionCount: countEdumapsSections(edumapsExport),
			cardCount: paths.reduce((count, path) => count + toJsonObjects(path.boxes).length, 0),
		};

		return summary;
	}

	private parseExport(source: BoardImportSource): EdumapsExport {
		const { content } = source;
		const edumapsExport = content === undefined ? EdumapsExportError.NOT_JSON : parseEdumapsExport(content);
		if (isEdumapsExportError(edumapsExport)) {
			throw new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_NOT_READABLE);
		}

		return edumapsExport;
	}

	// The link of an uploaded file gives the file, or a page with a player for a video or audio file. The file element
	// of a player page gets the address of the file from that page, or no address when the page gives none. Each request can
	// fail the attempt, so the link of an image or a PDF is not requested. See ADR 0020.
	private async replacePlayerPages(board: IntermediateBoard, signal: AbortSignal): Promise<void> {
		const playerElements = board.sections
			.flatMap((section) => section.cards)
			.flatMap((card) => card.elements)
			.flatMap((element) =>
				element.type === IntermediateElementType.FILE && element.url !== undefined && isEdumapsPlayerLink(element.url)
					? [{ element, link: element.url }]
					: []
			);
		const links = [...new Set(playerElements.map(({ link }) => link))];

		// One request at a time, so that a board with many files is no burst of requests to the source.
		const fileAddresses = await links.reduce(async (previous, link) => {
			const addresses = await previous;
			addresses.set(link, await this.findFileAddress(link, signal));

			return addresses;
		}, Promise.resolve(new Map<string, string | undefined>()));

		for (const { element, link } of playerElements) {
			element.url = fileAddresses.get(link);
		}
	}

	// Gives the link itself when it does not give an HTML page. The file transfer then handles the link as each file.
	private async findFileAddress(link: string, signal: AbortSignal): Promise<string | undefined> {
		try {
			const answer = await this.httpClient.requestFilePage({
				url: link,
				sourceType: this.type,
				maxSizeInBytes: EDUMAPS_PLAYER_PAGE_MAX_SIZE_IN_BYTES,
				signal,
			});
			const fileAddress =
				answer.status === STATUS_OK && answer.body !== undefined
					? findEdumapsMediaFileAddress(answer.body, answer.url)
					: link;

			return fileAddress;
		} catch (error) {
			if (!(error instanceof BoardImportJobRejectedError)) {
				throw error;
			}
			// A page above the size limit is not a player page. The file transfer rejects the link for each other reason.
			const isTooLarge = error.reason === BoardImportJobLogReason.SOURCE_RESPONSE_TOO_LARGE;
			const fileAddress = isTooLarge ? undefined : link;

			return fileAddress;
		}
	}
}
