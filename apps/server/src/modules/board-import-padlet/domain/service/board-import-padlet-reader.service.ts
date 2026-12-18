import {
	type BoardImportJob,
	BoardImportJobLogReason,
	BoardImportJobRejectedError,
	type BoardImportSource,
	BoardImportSourceHttpClientService,
	type BoardImportSourceReader,
	BoardImportSourceReaderRegistryService,
	BoardImportSourceRegistryService,
	type BoardImportSourceResponse,
	BoardImportSourceService,
	type BoardImportSourceSummary,
	BoardImportSourceTemporaryError,
	type IntermediateBoard,
	isJsonObject,
	type JsonObject,
	parseSourceAnswer,
	toJsonObjects,
	toText,
} from '@modules/board-import';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { BOARD_IMPORT_PADLET_CONFIG_TOKEN, BoardImportPadletConfig } from '../../board-import-padlet.config';
import { BOARD_IMPORT_PADLET_SOURCE_TYPE, BOARD_IMPORT_PADLET_SWITCH_KEY } from '../../board-import-padlet.constants';
import { hasPadletSections, mapPadletBoard } from './board-import-padlet-board';
import { parsePadletLink } from './board-import-padlet-link';
import { findPadletPreloadLinks, type PadletPreloadLinks } from './board-import-padlet-page';

// The page of a Padlet names no address for the sections. The import tries the API version of the posts, and the
// known version when the address of the posts has none.
const API_VERSION_PREFIX_PATTERN = /^\/api\/\d+\//;
const SECTIONS_RESOURCE = 'wall_sections';
const DEFAULT_SECTIONS_PATH = `/api/10/${SECTIONS_RESOURCE}`;
const SECTIONS_WALL_PARAM = 'wall_id';
const POSTS_PAGE_PARAM = 'page_start';
const NEXT_PAGE_ADDRESS_PATTERN = /^(https?:\/\/|\/)/i;
const STATUS_OK: number = HttpStatus.OK;

// Reads a Padlet the same way as the web app of Padlet does for a visitor. Padlet has no official interface for this.
@Injectable()
export class BoardImportPadletReaderService implements BoardImportSourceReader {
	public readonly type = BOARD_IMPORT_PADLET_SOURCE_TYPE;

	constructor(
		private readonly httpClient: BoardImportSourceHttpClientService,
		private readonly boardImportSourceService: BoardImportSourceService,
		boardImportSourceReaderRegistryService: BoardImportSourceReaderRegistryService,
		boardImportSourceRegistryService: BoardImportSourceRegistryService,
		@Inject(BOARD_IMPORT_PADLET_CONFIG_TOKEN) config: BoardImportPadletConfig
	) {
		boardImportSourceRegistryService.registerSource({
			type: this.type,
			switchKey: BOARD_IMPORT_PADLET_SWITCH_KEY,
			boardHosts: config.boardHosts,
			fileHosts: config.fileHosts,
		});
		boardImportSourceReaderRegistryService.registerReader(this);
	}

	// Rejects with BoardImportJobRejectedError when a visitor cannot read the Padlet with the link, and with another
	// error when a new attempt can help.
	public async readBoard(job: BoardImportJob, signal: AbortSignal): Promise<IntermediateBoard> {
		const posts: JsonObject[] = [];
		const { wall, sections } = await this.readParts(job.source, signal, (page): void => {
			for (const post of page) {
				posts.push(post);
			}
		});
		// The files of a Padlet are on its file hosts. An address on another host is a link that the user added.
		const isFileOfSource = (url: string): boolean => this.boardImportSourceService.isFileLinkOfSource(url, this.type);
		const intermediateBoard = mapPadletBoard({ wall, sections, posts }, job.source, isFileOfSource);

		return intermediateBoard;
	}

	// Rejects like readBoard. The numbers need the count of the posts, but not the content of a post.
	public async readSummary(source: BoardImportSource, signal: AbortSignal): Promise<BoardImportSourceSummary> {
		let cardCount = 0;
		const { wall, sections } = await this.readParts(source, signal, (page): void => {
			cardCount += page.length;
		});
		const summary: BoardImportSourceSummary = {
			title: toText(wall.title),
			sectionCount: Math.max(sections.length, 1),
			cardCount,
		};

		return summary;
	}

	private async readParts(
		source: BoardImportSource,
		signal: AbortSignal,
		onPostsPage: (posts: JsonObject[]) => void
	): Promise<{ wall: JsonObject; sections: JsonObject[] }> {
		if (source.link === undefined) {
			throw this.notReadable();
		}
		const link = parsePadletLink(source.link);
		if (link === undefined) {
			throw new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_LINK_NOT_A_BOARD);
		}

		const page = await this.get(link, signal);
		const preloadLinks = page.status === STATUS_OK ? findPadletPreloadLinks(page.body, page.url) : undefined;
		if (!preloadLinks) {
			throw this.notReadable();
		}

		const wall = await this.readWallAndPosts(preloadLinks, signal, onPostsPage);
		const sections = hasPadletSections(wall)
			? await this.readSections(wall, preloadLinks.postsUrl, page.url, signal)
			: [];

		return { wall, sections };
	}

	// Reads the starting state and the posts at the same time, as the page of the Padlet does. The error of the board
	// decides how the job ends, so it is used also when the posts fail first.
	private async readWallAndPosts(
		links: PadletPreloadLinks,
		signal: AbortSignal,
		onPostsPage: (posts: JsonObject[]) => void
	): Promise<JsonObject> {
		const postsAbortController = new AbortController();
		const postsSignal = AbortSignal.any([signal, postsAbortController.signal]);
		const readWall = async (): Promise<JsonObject> => {
			try {
				const wall = await this.readWall(links.startingStateUrl, signal);

				return wall;
			} catch (error) {
				postsAbortController.abort();
				throw error;
			}
		};

		const [wallResult, postsResult] = await Promise.allSettled([
			readWall(),
			this.readPosts(links.postsUrl, postsSignal, onPostsPage),
		]);
		if (wallResult.status === 'rejected') {
			throw wallResult.reason;
		}
		if (postsResult.status === 'rejected') {
			throw postsResult.reason;
		}

		return wallResult.value;
	}

	private async readWall(url: string, signal: AbortSignal): Promise<JsonObject> {
		const { status, body } = await this.get(url, signal);
		if (status !== STATUS_OK) {
			throw this.notReadable();
		}

		const { wall } = parseSourceAnswer(body);
		if (!isJsonObject(wall)) {
			throw this.notReadable();
		}

		return wall;
	}

	private async readPosts(
		firstUrl: string | undefined,
		signal: AbortSignal,
		onPage: (posts: JsonObject[]) => void
	): Promise<void> {
		const readUrls = new Set<string>();
		let url = firstUrl;
		while (url !== undefined && !readUrls.has(url)) {
			readUrls.add(url);
			const page = await this.readList(url, signal);
			onPage(toJsonObjects(page.data));
			url = this.findNextPostsUrl(page, url);
		}
	}

	// The source names the next page with an address or with the value of the page parameter. A value can contain a
	// colon, so only a text that starts like an address is one.
	private findNextPostsUrl(page: JsonObject, url: string): string | undefined {
		const next = isJsonObject(page.meta) ? page.meta.next : undefined;
		if ((typeof next !== 'string' && typeof next !== 'number') || next === '') {
			return undefined;
		}
		if (typeof next === 'string' && NEXT_PAGE_ADDRESS_PATTERN.test(next) && URL.canParse(next, url)) {
			const nextUrl = new URL(next, url).href;

			return nextUrl;
		}

		const nextUrl = new URL(url);
		nextUrl.searchParams.set(POSTS_PAGE_PARAM, String(next));

		return nextUrl.href;
	}

	private async readSections(
		wall: JsonObject,
		postsUrl: string,
		pageUrl: string,
		signal: AbortSignal
	): Promise<JsonObject[]> {
		const wallId = wall.id;
		if ((typeof wallId !== 'number' && typeof wallId !== 'string') || wallId === '') {
			throw this.notReadable();
		}

		const url = this.buildSectionsUrl(postsUrl, pageUrl);
		url.searchParams.set(SECTIONS_WALL_PARAM, String(wallId));
		const list = await this.readList(url.href, signal);
		const sections = toJsonObjects(list.data);
		// The source answers with an empty list for a Padlet that it does not find. A Padlet has at least one section.
		if (sections.length === 0) {
			throw this.notReadable();
		}

		return sections;
	}

	private buildSectionsUrl(postsUrl: string, pageUrl: string): URL {
		const { origin, pathname } = new URL(postsUrl);
		const apiVersionPrefix = API_VERSION_PREFIX_PATTERN.exec(pathname)?.[0];
		const url =
			apiVersionPrefix === undefined
				? new URL(DEFAULT_SECTIONS_PATH, pageUrl)
				: new URL(`${apiVersionPrefix}${SECTIONS_RESOURCE}`, origin);

		return url;
	}

	// The cards of a board are in the right sections only when each list is complete. So a list that is not readable
	// fails the attempt.
	private async readList(url: string, signal: AbortSignal): Promise<JsonObject> {
		const { status, body } = await this.get(url, signal);
		if (status !== STATUS_OK) {
			throw this.temporaryError('list with unexpected status', status);
		}

		const list = parseSourceAnswer(body);
		if (!Array.isArray(list.data)) {
			throw this.temporaryError('list without data');
		}

		return list;
	}

	private async get(url: string, signal: AbortSignal): Promise<BoardImportSourceResponse> {
		signal.throwIfAborted();

		const response = await this.httpClient.request({ method: 'GET', url, sourceType: this.type, signal });

		return response;
	}

	private notReadable(): BoardImportJobRejectedError {
		const error = new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_NOT_READABLE);

		return error;
	}

	// The error has no details of the answer, because the answer of the source can contain contents of the board.
	private temporaryError(detail: string, status?: number): BoardImportSourceTemporaryError {
		const error = new BoardImportSourceTemporaryError(detail, status);

		return error;
	}
}
