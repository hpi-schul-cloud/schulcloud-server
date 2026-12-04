import {
	type BoardImportJob,
	BoardImportJobLogReason,
	BoardImportJobRejectedError,
	BoardImportSourceHttpClientService,
	type BoardImportSourceReader,
	BoardImportSourceReaderRegistryService,
	type BoardImportSourceResponse,
	type IntermediateBoard,
} from '@modules/board-import';
import { HttpStatus, Injectable } from '@nestjs/common';
import { BOARD_IMPORT_PADLET_SOURCE_TYPE } from '../../board-import-padlet.constants';
import { checkPadletView, hasPadletSections, mapPadletBoard } from './board-import-padlet-board';
import { parsePadletLink } from './board-import-padlet-link';
import { findPadletPreloadLinks, type PadletPreloadLinks } from './board-import-padlet-page';
import { isJsonObject, type JsonObject, toJsonObjects } from './padlet-json';

// The page of a Padlet names no address for the sections. The import tries the API version of the posts, and the
// known version when the address of the posts has none.
const API_VERSION_PREFIX_PATTERN = /^\/api\/\d+\//;
const SECTIONS_RESOURCE = 'wall_sections';
const DEFAULT_SECTIONS_PATH = `/api/10/${SECTIONS_RESOURCE}`;
const SECTIONS_WALL_PARAM = 'wall_id';
const POSTS_PAGE_PARAM = 'page_start';
const NEXT_PAGE_ADDRESS_PATTERN = /^(https?:\/\/|\/)/i;
const STATUS_OK: number = HttpStatus.OK;

interface PadletStartingState {
	wall: JsonObject;
	fonts: JsonObject[];
}

// Reads a Padlet the same way as the web app of Padlet does for a visitor. Padlet has no official interface for this.
@Injectable()
export class BoardImportPadletReaderService implements BoardImportSourceReader {
	public readonly type = BOARD_IMPORT_PADLET_SOURCE_TYPE;

	constructor(
		private readonly httpClient: BoardImportSourceHttpClientService,
		boardImportSourceReaderRegistryService: BoardImportSourceReaderRegistryService
	) {
		boardImportSourceReaderRegistryService.registerReader(this);
	}

	// Rejects with BoardImportJobRejectedError when a visitor cannot read the Padlet with the link or when the Padlet
	// has a view that the import does not support, and with another error when a new attempt can help.
	public async readBoard(job: BoardImportJob, signal: AbortSignal): Promise<IntermediateBoard> {
		const link = job.source.link === undefined ? undefined : parsePadletLink(job.source.link);
		if (link === undefined) {
			throw this.notReadable();
		}

		const page = await this.get(link, signal);
		const preloadLinks = page.status === STATUS_OK ? findPadletPreloadLinks(page.body, page.url) : undefined;
		if (!preloadLinks) {
			throw this.notReadable();
		}

		const { wall, fonts, posts } = await this.readWallAndPosts(preloadLinks, signal);
		checkPadletView(wall);
		const sections = hasPadletSections(wall)
			? await this.readSections(wall, preloadLinks.postsUrl, page.url, signal)
			: [];
		const intermediateBoard = mapPadletBoard({ wall, fonts, sections, posts }, job.source);

		return intermediateBoard;
	}

	// Reads the starting state and the posts at the same time, as the page of the Padlet does. The error of the board
	// decides how the job ends, so it is used also when the posts fail first.
	private async readWallAndPosts(
		links: PadletPreloadLinks,
		signal: AbortSignal
	): Promise<PadletStartingState & { posts: JsonObject[] }> {
		const postsAbortController = new AbortController();
		const postsSignal = AbortSignal.any([signal, postsAbortController.signal]);
		const readStartingState = async (): Promise<PadletStartingState> => {
			try {
				const startingState = await this.readStartingState(links.startingStateUrl, signal);

				return startingState;
			} catch (error) {
				postsAbortController.abort();
				throw error;
			}
		};

		const [startingStateResult, postsResult] = await Promise.allSettled([
			readStartingState(),
			this.readPosts(links.postsUrl, postsSignal),
		]);
		if (startingStateResult.status === 'rejected') {
			throw startingStateResult.reason;
		}
		if (postsResult.status === 'rejected') {
			throw postsResult.reason;
		}
		const result = { ...startingStateResult.value, posts: postsResult.value };

		return result;
	}

	private async readStartingState(url: string, signal: AbortSignal): Promise<PadletStartingState> {
		const { status, body } = await this.get(url, signal);
		if (status !== STATUS_OK) {
			throw this.notReadable();
		}

		const { wall, constants } = this.parseJson(body);
		if (!isJsonObject(wall)) {
			throw this.notReadable();
		}
		const fonts = toJsonObjects(isJsonObject(constants) ? constants.allFonts : undefined);
		const startingState: PadletStartingState = { wall, fonts };

		return startingState;
	}

	private async readPosts(
		url: string | undefined,
		signal: AbortSignal,
		readUrls = new Set<string>()
	): Promise<JsonObject[]> {
		if (url === undefined || readUrls.has(url)) {
			return [];
		}

		readUrls.add(url);
		const page = await this.readList(url, signal);
		const nextUrl = this.findNextPostsUrl(page, url);
		const nextPosts = await this.readPosts(nextUrl, signal, readUrls);
		const posts = [...toJsonObjects(page.data), ...nextPosts];

		return posts;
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
			throw this.temporaryError();
		}

		const list = this.parseJson(body);
		if (!Array.isArray(list.data)) {
			throw this.temporaryError();
		}

		return list;
	}

	private async get(url: string, signal: AbortSignal): Promise<BoardImportSourceResponse> {
		signal.throwIfAborted();

		const response = await this.httpClient.request({ method: 'GET', url, sourceType: this.type, signal });

		return response;
	}

	private parseJson(body: string): JsonObject {
		let value: unknown;
		try {
			value = JSON.parse(body);
		} catch {
			throw this.temporaryError();
		}

		if (!isJsonObject(value)) {
			throw this.temporaryError();
		}

		return value;
	}

	private notReadable(): BoardImportJobRejectedError {
		const error = new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_NOT_READABLE);

		return error;
	}

	// The message has no details, because the answer of the source can contain contents of the board.
	private temporaryError(): Error {
		const error = new Error('Padlet request failed');

		return error;
	}
}
