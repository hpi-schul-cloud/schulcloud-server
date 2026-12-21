import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import {
	BoardImportJobLogReason,
	BoardImportJobRejectedError,
	BoardImportSourceHttpClientService,
	BoardImportSourceReaderRegistryService,
	BoardImportSourceRegistryService,
	BoardImportSourceService,
	BoardImportSourceTemporaryError,
	IntermediateElementType,
} from '@modules/board-import';
import { boardImportJobFactory } from '@modules/board-import/testing';
import { Test, type TestingModule } from '@nestjs/testing';
import { BOARD_IMPORT_PADLET_CONFIG_TOKEN, BoardImportPadletConfig } from '../../board-import-padlet.config';
import { BOARD_IMPORT_PADLET_SOURCE_TYPE, BOARD_IMPORT_PADLET_SWITCH_KEY } from '../../board-import-padlet.constants';
import { readPadletFixture } from '../../testing';
import { BoardImportPadletReaderService } from './board-import-padlet-reader.service';

describe(BoardImportPadletReaderService.name, () => {
	let module: TestingModule;
	let service: BoardImportPadletReaderService;
	let httpClient: DeepMocked<BoardImportSourceHttpClientService>;
	let sourceService: DeepMocked<BoardImportSourceService>;

	const link = 'https://padlet.com/owner/board-s025kpuw3zlaz14xz0s1';
	const startingStateUrl = 'https://padlet.com/api/11/padlet_starting_state?token=recorded-token';
	const postsUrl = 'https://padlet.com/api/10/wishes?wall_hashid=board_LPEJn3dN0ZOeABxp&page_start=&v=1796209151';
	const sectionsUrl = 'https://padlet.com/api/10/wall_sections?wall_id=274318366';
	const shelfBodies = [
		readPadletFixture('page-shelf.html'),
		readPadletFixture('starting-state-shelf.json'),
		readPadletFixture('posts-shelf.json'),
		readPadletFixture('sections-shelf.json'),
	];
	const [pageBody, startingStateBody, postsBody, sectionsBody] = shelfBodies;
	const shelfTitle = 'My supercalifragilisticexpialidocious padlet';
	const shelfSectionTitles = ['Bilders', 'Keine Bilders', 'Leer'];
	const shelfCardTitles = [['Falleros', 'Mjamjam'], ['FWU'], []];

	beforeAll(async () => {
		module = await Test.createTestingModule({
			providers: [
				BoardImportPadletReaderService,
				BoardImportSourceReaderRegistryService,
				BoardImportSourceRegistryService,
				{ provide: BOARD_IMPORT_PADLET_CONFIG_TOKEN, useValue: new BoardImportPadletConfig() },
				{ provide: BoardImportSourceHttpClientService, useValue: createMock<BoardImportSourceHttpClientService>() },
				{ provide: BoardImportSourceService, useValue: createMock<BoardImportSourceService>() },
			],
		}).compile();

		service = module.get(BoardImportPadletReaderService);
		httpClient = module.get(BoardImportSourceHttpClientService);
		sourceService = module.get(BoardImportSourceService);
	});

	afterAll(async () => {
		await module.close();
	});

	afterEach(() => {
		jest.resetAllMocks();
	});

	describe('when the service is created', () => {
		it('should register itself as the reader of Padlet', () => {
			const registry = module.get(BoardImportSourceReaderRegistryService);

			const result = registry.findByType(BOARD_IMPORT_PADLET_SOURCE_TYPE);

			expect(result).toBe(service);
		});

		it('should register the source Padlet with the hosts of the config', () => {
			const registry = module.get(BoardImportSourceRegistryService);
			const config = module.get<BoardImportPadletConfig>(BOARD_IMPORT_PADLET_CONFIG_TOKEN);

			const result = registry.findByType(BOARD_IMPORT_PADLET_SOURCE_TYPE);

			expect(result).toEqual({
				type: BOARD_IMPORT_PADLET_SOURCE_TYPE,
				switchKey: BOARD_IMPORT_PADLET_SWITCH_KEY,
				boardHosts: config.boardHosts,
				fileHosts: config.fileHosts,
			});
		});
	});

	const setupJob = (jobLink: string | undefined = link) => {
		const job = boardImportJobFactory.build({ source: { type: BOARD_IMPORT_PADLET_SOURCE_TYPE, link: jobLink } });
		const { signal } = new AbortController();

		return { job, signal };
	};

	// The answer of the mock has the address of its request, as an answer without a redirect has.
	const mockResponses = (...responses: { status?: number; body: string; url?: string }[]): void => {
		responses.forEach(({ status = 200, body, url }) =>
			httpClient.request.mockImplementationOnce((request) => Promise.resolve({ status, body, url: url ?? request.url }))
		);
	};

	const mockBodies = (...bodies: string[]): void => {
		mockResponses(
			...bodies.map((body) => {
				return { body };
			})
		);
	};

	// A request for the posts has a signal of its own.
	const expectRequest = (call: number, url: string, signal?: AbortSignal): void => {
		expect(httpClient.request).toHaveBeenNthCalledWith(call, {
			method: 'GET',
			url,
			sourceType: BOARD_IMPORT_PADLET_SOURCE_TYPE,
			signal: signal ?? expect.any(AbortSignal),
		});
	};

	const readBoardError = async (...args: Parameters<BoardImportPadletReaderService['readBoard']>): Promise<unknown> => {
		const error: unknown = await service.readBoard(...args).catch((e: unknown) => e);

		return error;
	};

	const expectNotReadable = (error: unknown): void => {
		expect(error).toBeInstanceOf(BoardImportJobRejectedError);
		expect(error).toHaveProperty('reason', BoardImportJobLogReason.SOURCE_NOT_READABLE);
	};

	const expectNotABoard = (error: unknown): void => {
		expect(error).toBeInstanceOf(BoardImportJobRejectedError);
		expect(error).toHaveProperty('reason', BoardImportJobLogReason.SOURCE_LINK_NOT_A_BOARD);
	};

	const expectTemporaryError = (error: unknown, expected: { detail: string; status?: number }): void => {
		expect(error).toBeInstanceOf(BoardImportSourceTemporaryError);
		expect(error).toMatchObject(expected);
	};

	describe('readBoard', () => {
		describe('when the posts are read', () => {
			const setup = () => {
				const { job, signal } = setupJob();
				mockResponses({ body: pageBody });
				// The answers never come, so the test sees which requests are open at the same time.
				httpClient.request.mockReturnValueOnce(new Promise(() => {})).mockReturnValueOnce(new Promise(() => {}));
				const requestCount = 3;

				return { job, signal, requestCount };
			};

			it('should not wait for the starting state', async () => {
				const { job, signal, requestCount } = setup();

				void service.readBoard(job, signal);
				await new Promise(setImmediate);

				expect(httpClient.request).toHaveBeenCalledTimes(requestCount);
			});
		});

		describe('when the Padlet shows sections', () => {
			const setup = () => {
				const { job, signal } = setupJob();
				mockBodies(...shelfBodies);
				const requestCount = shelfBodies.length;

				return { job, signal, requestCount };
			};

			it('should return the board with one section for each section of the Padlet', async () => {
				const { job, signal } = setup();

				const result = await service.readBoard(job, signal);

				expect(result).toEqual(expect.objectContaining({ source: job.source, title: shelfTitle }));
				expect(result.sections.map((section) => section.title)).toEqual(shelfSectionTitles);
			});

			it('should return the cards of the posts', async () => {
				const { job, signal } = setup();

				const result = await service.readBoard(job, signal);

				const cardTitles = result.sections.map((section) => section.cards.map((card) => card.title));
				expect(cardTitles).toEqual(shelfCardTitles);
			});

			it('should map an attachment to a file only when the import can load it from the source', async () => {
				const { job, signal } = setup();
				sourceService.isFileLinkOfSource.mockReturnValueOnce(true).mockReturnValueOnce(false);

				const result = await service.readBoard(job, signal);

				const attachmentTypes = result.sections[0].cards.map((card) => card.elements.at(-1)?.type);
				expect(attachmentTypes).toEqual([IntermediateElementType.FILE, IntermediateElementType.LINK]);
				expect(sourceService.isFileLinkOfSource).toHaveBeenCalledWith(
					expect.any(String),
					BOARD_IMPORT_PADLET_SOURCE_TYPE
				);
			});

			it('should read the page, the starting state, the posts and the sections', async () => {
				const { job, signal, requestCount } = setup();

				await service.readBoard(job, signal);

				expect(httpClient.request).toHaveBeenCalledTimes(requestCount);
				expectRequest(1, link, signal);
				expectRequest(2, startingStateUrl, signal);
				expectRequest(3, postsUrl);
				expectRequest(4, sectionsUrl, signal);
			});
		});

		describe('when the Padlet does not show sections', () => {
			const setup = () => {
				const { job, signal } = setupJob();
				mockBodies(
					readPadletFixture('page-grid.html'),
					readPadletFixture('starting-state-grid.json'),
					readPadletFixture('posts-grid.json')
				);
				const requestCount = 3;
				const sectionTitles = [''];
				const cardTitles = ['Oopsie', 'FWU', 'Bum', 'Grünwald', 'Red post'];

				return { job, signal, requestCount, sectionTitles, cardTitles };
			};

			it('should return the board with one section and not read the sections', async () => {
				const { job, signal, requestCount, sectionTitles, cardTitles } = setup();

				const result = await service.readBoard(job, signal);

				expect(result.sections.map((section) => section.title)).toEqual(sectionTitles);
				expect(result.sections[0].cards.map((card) => card.title)).toEqual(cardTitles);
				expect(httpClient.request).toHaveBeenCalledTimes(requestCount);
			});
		});

		describe('when the Padlet is a map', () => {
			const setup = () => {
				const { job, signal } = setupJob();
				mockBodies(
					readPadletFixture('page-map.html'),
					readPadletFixture('starting-state-map.json'),
					readPadletFixture('posts-map.json')
				);
				const requestCount = 3;
				const sectionCount = 1;
				const coordinates = [
					{ latitude: 48.0676439, longitude: 11.5469239 },
					{ latitude: 39.4739832, longitude: -0.3722242 },
					{ latitude: 48.3705449, longitude: 10.89779 },
				];

				return { job, signal, requestCount, sectionCount, coordinates };
			};

			it('should return the cards with the coordinates of their posts and not read the sections', async () => {
				const { job, signal, requestCount, sectionCount, coordinates } = setup();

				const result = await service.readBoard(job, signal);

				expect(result.sections).toHaveLength(sectionCount);
				expect(result.sections[0].cards.map((card) => card.coordinates)).toEqual(coordinates);
				expect(httpClient.request).toHaveBeenCalledTimes(requestCount);
			});
		});

		describe('when the source redirects the page to another host', () => {
			const setup = () => {
				const { job, signal } = setupJob();
				const host = 'https://school.padlet.org';
				mockResponses(
					{ body: pageBody, url: `${host}/owner/board-s025kpuw3zlaz14xz0s1` },
					{ body: startingStateBody },
					{ body: postsBody },
					{ body: sectionsBody }
				);
				const urls = [startingStateUrl, postsUrl, sectionsUrl].map((url) => url.replace('https://padlet.com', host));

				return { job, signal, urls };
			};

			it('should send the next requests to that host', async () => {
				const { job, signal, urls } = setup();

				await service.readBoard(job, signal);

				urls.forEach((url, index) => expectRequest(index + 2, url));
			});
		});

		describe.each([
			{
				name: 'has another host and API version',
				pagePostsUrl: 'https://api.padlet.com/api/12/wishes',
				expectedSectionsUrl: 'https://api.padlet.com/api/12/wall_sections?wall_id=274318366',
			},
			{
				name: 'has no API version',
				pagePostsUrl: 'https://cdn.padlet.com/wishes',
				expectedSectionsUrl: sectionsUrl,
			},
		])('when the address of the posts $name', ({ pagePostsUrl, expectedSectionsUrl }) => {
			const setup = () => {
				const { job, signal } = setupJob();
				const page = `<link id="starting-state-preload" href="${startingStateUrl}"><link id="wishes-preload" href="${pagePostsUrl}">`;
				mockBodies(page, startingStateBody, postsBody, sectionsBody);

				return { job, signal, expectedSectionsUrl };
			};

			it('should read the sections from the matching address', async () => {
				const { job, signal, expectedSectionsUrl: url } = setup();

				await service.readBoard(job, signal);

				expectRequest(4, url, signal);
			});
		});

		describe('when the posts have more than one page', () => {
			const setup = (next: string | number, nextUrl: string) => {
				const { job, signal } = setupJob();
				const firstPage = JSON.stringify({ data: [], meta: { next } });
				mockBodies(pageBody, startingStateBody, firstPage, postsBody, sectionsBody);
				const requestCount = 5;

				return { job, signal, nextUrl, requestCount };
			};

			it.each([
				{ name: 'a number', next: 2, nextUrl: postsUrl.replace('page_start=', 'page_start=2') },
				{ name: 'a text', next: 'cursor', nextUrl: postsUrl.replace('page_start=', 'page_start=cursor') },
				{
					name: 'a text with a colon',
					next: 'cursor:2',
					nextUrl: postsUrl.replace('page_start=', 'page_start=cursor%3A2'),
				},
				{
					name: 'a full address',
					next: 'https://padlet.com/api/10/wishes?page_start=2',
					nextUrl: 'https://padlet.com/api/10/wishes?page_start=2',
				},
				{
					name: 'a path',
					next: '/api/10/wishes?page_start=2',
					nextUrl: 'https://padlet.com/api/10/wishes?page_start=2',
				},
			])('should read the next page when the source names it with $name', async ({ next, nextUrl: expectedUrl }) => {
				const { job, signal, nextUrl, requestCount } = setup(next, expectedUrl);

				await service.readBoard(job, signal);

				expect(httpClient.request).toHaveBeenCalledTimes(requestCount);
				expectRequest(4, nextUrl);
			});
		});

		describe('when the source names a page of the posts again', () => {
			const setup = () => {
				const { job, signal } = setupJob();
				const repeatedPage = JSON.stringify({ data: [], meta: { next: postsUrl } });
				mockBodies(pageBody, startingStateBody, repeatedPage, sectionsBody);
				const requestCount = 4;

				return { job, signal, requestCount };
			};

			it('should not read that page a second time', async () => {
				const { job, signal, requestCount } = setup();

				await service.readBoard(job, signal);

				expect(httpClient.request).toHaveBeenCalledTimes(requestCount);
			});
		});

		describe.each([
			{ name: 'no meta data', postsPage: { data: [] } },
			{ name: 'an empty next page', postsPage: { data: [], meta: { next: '' } } },
			{ name: 'a next page that is no text and no number', postsPage: { data: [], meta: { next: { page: 2 } } } },
		])('when a page of the posts has $name', ({ postsPage }) => {
			const setup = () => {
				const { job, signal } = setupJob();
				mockBodies(pageBody, startingStateBody, JSON.stringify(postsPage), sectionsBody);
				const requestCount = 4;

				return { job, signal, requestCount };
			};

			it('should read no more page of the posts', async () => {
				const { job, signal, requestCount } = setup();

				await service.readBoard(job, signal);

				expect(httpClient.request).toHaveBeenCalledTimes(requestCount);
			});
		});

		describe('when the job has no link', () => {
			const setup = () => {
				const job = boardImportJobFactory.build({ source: { type: BOARD_IMPORT_PADLET_SOURCE_TYPE, link: undefined } });
				const { signal } = new AbortController();

				return { job, signal };
			};

			it('should reject the job and send no request', async () => {
				const { job, signal } = setup();

				const error = await readBoardError(job, signal);

				expectNotReadable(error);
				expect(httpClient.request).not.toHaveBeenCalled();
			});
		});

		describe('when the link has not the format of a board link', () => {
			const setup = () => {
				const { job, signal } = setupJob('https://padlet.com/api/10/wishes');

				return { job, signal };
			};

			it('should reject with the reason SOURCE_LINK_NOT_A_BOARD', async () => {
				const { job, signal } = setup();

				const error = await readBoardError(job, signal);

				expectNotABoard(error);
			});

			it('should send no request', async () => {
				const { job, signal } = setup();

				await readBoardError(job, signal);

				expect(httpClient.request).not.toHaveBeenCalled();
			});
		});

		describe('when the source does not give the page', () => {
			const setup = (status: number) => {
				const { job, signal } = setupJob();
				mockResponses({ status, body: pageBody });
				const requestCount = 1;

				return { job, signal, requestCount };
			};

			it.each([401, 403, 404, 204])('should reject the job for the status %s', async (status: number) => {
				const { job, signal, requestCount } = setup(status);

				const error = await readBoardError(job, signal);

				expectNotReadable(error);
				expect(httpClient.request).toHaveBeenCalledTimes(requestCount);
			});
		});

		describe('when the page does not name the data of a Padlet', () => {
			const setup = () => {
				const { job, signal } = setupJob();
				mockBodies('<html><head><title>Log in</title></head><body></body></html>');
				const requestCount = 1;

				return { job, signal, requestCount };
			};

			it('should reject the job', async () => {
				const { job, signal, requestCount } = setup();

				const error = await readBoardError(job, signal);

				expectNotReadable(error);
				expect(httpClient.request).toHaveBeenCalledTimes(requestCount);
			});
		});

		describe('when the source does not give the starting state', () => {
			const setup = (status: number) => {
				const { job, signal } = setupJob();
				mockResponses({ body: pageBody }, { status, body: '' }, { status, body: '' });

				return { job, signal };
			};

			it.each([401, 403, 404])('should reject the job for the status %s', async (status: number) => {
				const { job, signal } = setup(status);

				const error = await readBoardError(job, signal);

				expectNotReadable(error);
			});

			it('should end the read of the posts', async () => {
				const { job, signal } = setup(403);

				await readBoardError(job, signal);

				const { signal: postsSignal } = httpClient.request.mock.calls[2][0];
				expect(postsSignal.aborted).toBe(true);
				expect(signal.aborted).toBe(false);
			});
		});

		describe('when the posts fail before the source refuses the starting state', () => {
			const setup = () => {
				const { job, signal } = setupJob();
				mockResponses({ body: pageBody });
				httpClient.request
					.mockImplementationOnce(
						(request) =>
							new Promise((resolve) => {
								setImmediate(() => resolve({ status: 403, body: '', url: request.url }));
							})
					)
					.mockImplementationOnce((request) => Promise.resolve({ status: 500, body: '', url: request.url }));

				return { job, signal };
			};

			it('should reject the job', async () => {
				const { job, signal } = setup();

				const error = await readBoardError(job, signal);

				expectNotReadable(error);
			});
		});

		describe.each([
			{ name: 'has no board', body: '{"user":{}}' },
			{ name: 'has a board that is no object', body: '{"wall":[]}' },
		])('when the starting state $name', ({ body }) => {
			const setup = () => {
				const { job, signal } = setupJob();
				mockBodies(pageBody, body);

				return { job, signal };
			};

			it('should reject the job', async () => {
				const { job, signal } = setup();

				const error = await readBoardError(job, signal);

				expectNotReadable(error);
			});
		});

		describe.each([
			{ name: 'is not JSON', body: '<html></html>', detail: 'answer is not JSON' },
			{ name: 'is no JSON object', body: '[]', detail: 'answer is no JSON object' },
		])('when the starting state $name', ({ body, detail }) => {
			const setup = () => {
				const { job, signal } = setupJob();
				mockBodies(pageBody, body);

				return { job, signal };
			};

			it('should fail the attempt', async () => {
				const { job, signal } = setup();

				const error = await readBoardError(job, signal);

				expectTemporaryError(error, { detail });
			});
		});

		describe.each([
			{
				name: 'has a status that is not 200',
				response: { status: 403, body: postsBody },
				expected: { detail: 'list with unexpected status', status: 403 },
			},
			{
				name: 'is not JSON',
				response: { body: 'no json' },
				expected: { detail: 'answer is not JSON' },
			},
			{
				name: 'has no list',
				response: { body: '{"error":"x"}' },
				expected: { detail: 'list without data' },
			},
		])('when a page of the posts $name', ({ response, expected }) => {
			const setup = () => {
				const { job, signal } = setupJob();
				mockResponses({ body: pageBody }, { body: startingStateBody }, response);

				return { job, signal };
			};

			it('should fail the attempt', async () => {
				const { job, signal } = setup();

				const error = await readBoardError(job, signal);

				expectTemporaryError(error, expected);
			});
		});

		describe.each([
			{
				name: 'has a status that is not 200',
				response: { status: 404, body: sectionsBody },
				expected: { detail: 'list with unexpected status', status: 404 },
			},
			{ name: 'has no list', response: { body: '{}' }, expected: { detail: 'list without data' } },
		])('when the answer for the sections $name', ({ response, expected }) => {
			const setup = () => {
				const { job, signal } = setupJob();
				mockResponses({ body: pageBody }, { body: startingStateBody }, { body: postsBody }, response);

				return { job, signal };
			};

			it('should fail the attempt and not return a board with one section', async () => {
				const { job, signal } = setup();

				const error = await readBoardError(job, signal);

				expectTemporaryError(error, expected);
			});
		});

		describe('when the answer for the sections has an empty list', () => {
			const setup = () => {
				const { job, signal } = setupJob();
				mockBodies(pageBody, startingStateBody, postsBody, '{"data":[]}');

				return { job, signal };
			};

			it('should reject the job and not return a board with one section', async () => {
				const { job, signal } = setup();

				const error = await readBoardError(job, signal);

				expectNotReadable(error);
			});
		});

		describe.each([
			{ name: 'has no id', id: undefined },
			{ name: 'has an empty id', id: '' },
		])('when the board with sections $name', ({ id }) => {
			const setup = () => {
				const { job, signal } = setupJob();
				const startingState = JSON.stringify({
					wall: { id, title: 'Board', wish_arrangement: { group_by: 'section' } },
				});
				mockBodies(pageBody, startingState, postsBody);

				return { job, signal };
			};

			it('should reject the job', async () => {
				const { job, signal } = setup();

				const error = await readBoardError(job, signal);

				expectNotReadable(error);
			});
		});

		describe('when the board has a text as id', () => {
			const setup = () => {
				const { job, signal } = setupJob();
				const id = 'wall 1';
				const startingState = JSON.stringify({
					wall: { id, wish_arrangement: { group_by: 'section' } },
				});
				mockBodies(pageBody, startingState, postsBody, sectionsBody);
				const url = 'https://padlet.com/api/10/wall_sections?wall_id=wall+1';

				return { job, signal, url };
			};

			it('should send the id as a query value', async () => {
				const { job, signal, url } = setup();

				await service.readBoard(job, signal);

				expectRequest(4, url, signal);
			});
		});

		describe('when the client rejects a request', () => {
			const setup = () => {
				const { job, signal } = setupJob();
				const clientError = new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_LINK_REJECTED);
				httpClient.request.mockRejectedValueOnce(clientError);

				return { job, signal, clientError };
			};

			it('should pass the error on', async () => {
				const { job, signal, clientError } = setup();

				const error = await readBoardError(job, signal);

				expect(error).toBe(clientError);
			});
		});

		describe('when the signal is aborted', () => {
			const setup = () => {
				const { job } = setupJob();
				const controller = new AbortController();
				const reason = new Error('aborted');
				controller.abort(reason);

				return { job, signal: controller.signal, reason };
			};

			it('should reject with the reason and send no request', async () => {
				const { job, signal, reason } = setup();

				const error = await readBoardError(job, signal);

				expect(error).toBe(reason);
				expect(httpClient.request).not.toHaveBeenCalled();
			});
		});
	});

	describe('readSummary', () => {
		describe('when the Padlet shows sections', () => {
			const setup = () => {
				const { job, signal } = setupJob();
				mockBodies(...shelfBodies);
				const { data: sections } = JSON.parse(sectionsBody) as { data: unknown[] };
				const { data: posts } = JSON.parse(postsBody) as { data: unknown[] };
				const { wall } = JSON.parse(startingStateBody) as { wall: { title: string } };
				const requestCount = shelfBodies.length;

				return {
					source: job.source,
					signal,
					requestCount,
					title: wall.title,
					sectionCount: sections.length,
					cardCount: posts.length,
				};
			};

			it('should return the title and the numbers of the fixture', async () => {
				const { source, signal, title, sectionCount, cardCount } = setup();

				const result = await service.readSummary(source, signal);

				expect(result).toEqual({ title, sectionCount, cardCount });
			});

			it('should read the page, the starting state, the posts and the sections', async () => {
				const { source, signal, requestCount } = setup();

				await service.readSummary(source, signal);

				expect(httpClient.request).toHaveBeenCalledTimes(requestCount);
				expectRequest(4, sectionsUrl, signal);
			});
		});

		describe('when the posts have more than one page', () => {
			const setup = () => {
				const { job, signal } = setupJob();
				const { data: posts } = JSON.parse(postsBody) as { data: unknown[] };
				const firstPage = JSON.stringify({ data: posts, meta: { next: 2 } });
				mockBodies(pageBody, startingStateBody, firstPage, postsBody, sectionsBody);
				const nextUrl = postsUrl.replace('page_start=', 'page_start=2');
				const requestCount = 5;

				return { source: job.source, signal, nextUrl, requestCount, cardCount: posts.length * 2 };
			};

			it('should count the posts of all pages', async () => {
				const { source, signal, cardCount } = setup();

				const result = await service.readSummary(source, signal);

				expect(result).toHaveProperty('cardCount', cardCount);
			});

			it('should send a request for each page', async () => {
				const { source, signal, nextUrl, requestCount } = setup();

				await service.readSummary(source, signal);

				expect(httpClient.request).toHaveBeenCalledTimes(requestCount);
				expectRequest(3, postsUrl);
				expectRequest(4, nextUrl);
				expectRequest(5, sectionsUrl, signal);
			});
		});

		describe('when the signal is aborted after the first page of the posts', () => {
			const setup = () => {
				const { job } = setupJob();
				const controller = new AbortController();
				const reason = new Error('aborted');
				const firstPage = JSON.stringify({ data: [], meta: { next: 2 } });
				mockBodies(pageBody, startingStateBody);
				httpClient.request.mockImplementationOnce((request) => {
					controller.abort(reason);

					return Promise.resolve({ status: 200, body: firstPage, url: request.url });
				});
				const requestCount = 3;

				return { source: job.source, signal: controller.signal, reason, requestCount };
			};

			it('should reject with the reason and not read the next page', async () => {
				const { source, signal, reason, requestCount } = setup();

				const error: unknown = await service.readSummary(source, signal).catch((e: unknown) => e);

				expect(error).toBe(reason);
				expect(httpClient.request).toHaveBeenCalledTimes(requestCount);
			});
		});

		describe('when the Padlet has no sections', () => {
			const setup = () => {
				const { job, signal } = setupJob();
				mockBodies(
					readPadletFixture('page-grid.html'),
					readPadletFixture('starting-state-grid.json'),
					readPadletFixture('posts-grid.json')
				);
				const { data: posts } = JSON.parse(readPadletFixture('posts-grid.json')) as { data: unknown[] };
				const { wall } = JSON.parse(readPadletFixture('starting-state-grid.json')) as { wall: { title: string } };
				const requestCount = 3;

				return { source: job.source, signal, requestCount, title: wall.title, cardCount: posts.length };
			};

			it('should return one section and send no request for sections', async () => {
				const { source, signal, requestCount, title, cardCount } = setup();

				const result = await service.readSummary(source, signal);

				expect(result).toEqual({ title, sectionCount: 1, cardCount });
				expect(httpClient.request).toHaveBeenCalledTimes(requestCount);
			});
		});

		describe('when the link has not the format of a board link', () => {
			const setup = () => {
				const { job, signal } = setupJob('https://padlet.com/api/10/wishes');

				return { source: job.source, signal };
			};

			it('should reject with the reason SOURCE_LINK_NOT_A_BOARD', async () => {
				const { source, signal } = setup();

				const error: unknown = await service.readSummary(source, signal).catch((e: unknown) => e);

				expectNotABoard(error);
			});

			it('should send no request', async () => {
				const { source, signal } = setup();

				await service.readSummary(source, signal).catch(() => undefined);

				expect(httpClient.request).not.toHaveBeenCalled();
			});
		});

		describe('when the source does not give the page', () => {
			const setup = () => {
				const { job, signal } = setupJob();
				mockResponses({ status: 404, body: pageBody });

				return { source: job.source, signal };
			};

			it('should reject with the reason that the source is not readable', async () => {
				const { source, signal } = setup();

				const error: unknown = await service.readSummary(source, signal).catch((e: unknown) => e);

				expectNotReadable(error);
			});
		});
	});
});
