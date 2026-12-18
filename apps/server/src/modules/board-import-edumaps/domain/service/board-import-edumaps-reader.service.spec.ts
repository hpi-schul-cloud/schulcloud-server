import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import {
	BoardImportJobLogReason,
	BoardImportJobRejectedError,
	BoardImportSourceHttpClientService,
	BoardImportSourceReaderRegistryService,
	BoardImportSourceRegistryService,
	type IntermediateBoard,
	IntermediateElementType,
} from '@modules/board-import';
import { boardImportJobFactory } from '@modules/board-import/testing';
import { Test, type TestingModule } from '@nestjs/testing';
import { BOARD_IMPORT_EDUMAPS_SOURCE_TYPE } from '../../board-import-edumaps.constants';
import { readEdumapsFixture } from '../../testing';
import { BoardImportEdumapsReaderService } from './board-import-edumaps-reader.service';
import { EDUMAPS_PLAYER_PAGE_MAX_SIZE_IN_BYTES } from './edumaps-player-page';
import { EDUMAPS_SOURCE_DEFINITION } from './edumaps-source-definition';

describe(BoardImportEdumapsReaderService.name, () => {
	let module: TestingModule;
	let service: BoardImportEdumapsReaderService;
	let httpClient: DeepMocked<BoardImportSourceHttpClientService>;

	const boardTitle = 'Testboard';

	beforeAll(async () => {
		module = await Test.createTestingModule({
			providers: [
				BoardImportEdumapsReaderService,
				BoardImportSourceReaderRegistryService,
				BoardImportSourceRegistryService,
				{ provide: BoardImportSourceHttpClientService, useValue: createMock<BoardImportSourceHttpClientService>() },
			],
		}).compile();

		service = module.get(BoardImportEdumapsReaderService);
		httpClient = module.get(BoardImportSourceHttpClientService);
	});

	afterEach(() => {
		jest.resetAllMocks();
	});

	afterAll(async () => {
		await module.close();
	});

	const setupJob = (content: string | undefined) => {
		const job = boardImportJobFactory.build({
			source: { type: BOARD_IMPORT_EDUMAPS_SOURCE_TYPE, link: undefined, content },
		});

		return { job, signal: new AbortController().signal };
	};

	const buildExport = (...boxContents: string[]): string => {
		const boxes = boxContents.map((content) => {
			return { title: 'Box', content };
		});
		const content = JSON.stringify({
			formatversion: 2,
			mapdata: { title: boardTitle },
			paths: [{ title: 'Column', boxes }],
		});

		return content;
	};

	const buildPlayerPage = (source: string): string =>
		`<html><body><video><source src="${source}"></video></body></html>`;

	const getFiles = (board: IntermediateBoard) => {
		const elements = board.sections.flatMap((section) => section.cards).flatMap((card) => card.elements);
		const files = elements.filter((element) => element.type === IntermediateElementType.FILE);

		return files;
	};

	const readBoardError = async (
		...args: Parameters<BoardImportEdumapsReaderService['readBoard']>
	): Promise<unknown> => {
		try {
			await service.readBoard(...args);
		} catch (error: unknown) {
			return error;
		}

		return undefined;
	};

	const expectNotReadable = (error: unknown): void => {
		expect(error).toBeInstanceOf(BoardImportJobRejectedError);
		expect(error).toHaveProperty('reason', BoardImportJobLogReason.SOURCE_NOT_READABLE);
	};

	describe('when the service is created', () => {
		it('should register itself as the reader of Edumaps', () => {
			const registry = module.get(BoardImportSourceReaderRegistryService);

			const result = registry.findByType(BOARD_IMPORT_EDUMAPS_SOURCE_TYPE);

			expect(result).toBe(service);
		});

		it('should register the source Edumaps with its export file', () => {
			const registry = module.get(BoardImportSourceRegistryService);

			const result = registry.findByType(BOARD_IMPORT_EDUMAPS_SOURCE_TYPE);

			expect(result).toEqual({
				...EDUMAPS_SOURCE_DEFINITION,
				importFile: { ...EDUMAPS_SOURCE_DEFINITION.importFile, check: expect.any(Function) },
			});
		});

		it('should have the type of Edumaps', () => {
			expect(service.type).toEqual(BOARD_IMPORT_EDUMAPS_SOURCE_TYPE);
		});
	});

	describe('readBoard', () => {
		describe('when the job has the content of an export', () => {
			const setup = () => {
				const content = readEdumapsFixture('export-pinboard.json');
				const { job, signal } = setupJob(content);
				httpClient.requestFilePage.mockImplementation(({ url }) => Promise.resolve({ status: 200, url }));

				const sectionTitles = ['💡 Basics', '🎬 More colors and files', '✍️ More things', 'Unsupported stuff'];
				const cardCounts = [2, 6, 5, 5];

				return { job, signal, content, sectionTitles, cardCounts };
			};

			it('should return the board with the title of the map and one section for each column', async () => {
				const { job, signal, sectionTitles } = setup();

				const result = await service.readBoard(job, signal);

				expect(result).toMatchObject({
					version: 1,
					source: { type: BOARD_IMPORT_EDUMAPS_SOURCE_TYPE },
					title: boardTitle,
				});
				expect(result.sections.map((section) => section.title)).toEqual(sectionTitles);
			});

			it('should return one card for each box', async () => {
				const { job, signal, cardCounts } = setup();

				const result = await service.readBoard(job, signal);

				expect(result.sections.map((section) => section.cards.length)).toEqual(cardCounts);
			});

			it('should return the source without the content of the file', async () => {
				const { job, signal, content } = setup();

				const result = await service.readBoard(job, signal);

				expect(job.source.content).toEqual(content);
				expect(result.source).not.toHaveProperty('content');
				expect(JSON.stringify(result)).not.toContain('formatversion');
			});
		});

		describe('when the link of an uploaded file gives a player page with the address of the file', () => {
			const setup = () => {
				const link = 'https://www.edumaps.de/file/123.mp4/key';
				const fileAddress = 'https://www.edumaps.de/u/1/123.mp4';
				const { job, signal } = setupJob(buildExport(`${link}\nVideo.mp4`));
				httpClient.requestFilePage.mockResolvedValueOnce({
					status: 200,
					url: link,
					body: buildPlayerPage('/u/1/123.mp4'),
				});

				return { job, signal, link, fileAddress };
			};

			it('should return the file element with the address of the file', async () => {
				const { job, signal, fileAddress } = setup();

				const result = await service.readBoard(job, signal);

				expect(getFiles(result)).toEqual([
					{ type: IntermediateElementType.FILE, name: 'Video.mp4', caption: 'Video.mp4', url: fileAddress },
				]);
			});

			it('should request the link from the file hosts of Edumaps, with the size limit', async () => {
				const { job, signal, link } = setup();

				await service.readBoard(job, signal);

				expect(httpClient.requestFilePage).toHaveBeenCalledWith({
					url: link,
					sourceType: BOARD_IMPORT_EDUMAPS_SOURCE_TYPE,
					maxSizeInBytes: EDUMAPS_PLAYER_PAGE_MAX_SIZE_IN_BYTES,
					signal,
				});
				expect(httpClient.request).not.toHaveBeenCalled();
			});
		});

		describe('when the link of an uploaded file gives a page without the address of a file', () => {
			it.each([
				['has no player', '<html><body><p>Not found</p></body></html>'],
				['has an address on another host', buildPlayerPage('https://evil.example/1.mp4')],
			])('should return the file element without an address when the page %s', async (_name, body) => {
				const link = 'https://www.edumaps.de/file/123.mp4/key';
				const { job, signal } = setupJob(buildExport(`${link}\nVideo.mp4`));
				httpClient.requestFilePage.mockResolvedValueOnce({ status: 200, url: link, body });

				const result = await service.readBoard(job, signal);

				expect(getFiles(result)).toEqual([
					{ type: IntermediateElementType.FILE, name: 'Video.mp4', caption: 'Video.mp4' },
				]);
			});
		});

		describe('when the link of an uploaded file redirects to a player page with a relative address', () => {
			const setup = () => {
				const link = 'https://www.edumaps.de/file/123.mp4/key';
				const pageUrl = 'https://www.edumaps.de/player/123/';
				const fileAddress = 'https://www.edumaps.de/player/123/123.mp4';
				const { job, signal } = setupJob(buildExport(`${link}\nVideo.mp4`));
				httpClient.requestFilePage.mockResolvedValueOnce({
					status: 200,
					url: pageUrl,
					body: buildPlayerPage('123.mp4'),
				});

				return { job, signal, fileAddress };
			};

			it('should resolve the address against the URL of the page', async () => {
				const { job, signal, fileAddress } = setup();

				const result = await service.readBoard(job, signal);

				expect(getFiles(result)).toEqual([
					{ type: IntermediateElementType.FILE, name: 'Video.mp4', caption: 'Video.mp4', url: fileAddress },
				]);
			});
		});

		describe('when the page is above the size limit', () => {
			it('should return the file element without an address', async () => {
				const { job, signal } = setupJob(buildExport('https://www.edumaps.de/file/123.mp4/key\nVideo.mp4'));
				httpClient.requestFilePage.mockRejectedValueOnce(
					new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_RESPONSE_TOO_LARGE)
				);

				const result = await service.readBoard(job, signal);

				expect(getFiles(result)).toEqual([
					{ type: IntermediateElementType.FILE, name: 'Video.mp4', caption: 'Video.mp4' },
				]);
			});
		});

		describe('when the link of an uploaded file does not give an HTML page with status 200', () => {
			const link = 'https://www.edumaps.de/file/123.mp4/key';

			it.each([
				['a file', { status: 200, url: link }],
				['an error status without a page', { status: 404, url: link }],
				['an error status with a page', { status: 404, url: link, body: buildPlayerPage('/u/1/123.mp4') }],
			])('should keep the link as the address of the file for %s', async (_name, answer) => {
				const { job, signal } = setupJob(buildExport(`${link}\nVideo.mp4`));
				httpClient.requestFilePage.mockResolvedValueOnce(answer);

				const result = await service.readBoard(job, signal);

				expect(getFiles(result)).toEqual([
					{ type: IntermediateElementType.FILE, name: 'Video.mp4', caption: 'Video.mp4', url: link },
				]);
			});

			it.each([BoardImportJobLogReason.SOURCE_LINK_REJECTED, BoardImportJobLogReason.SOURCE_TOO_MANY_REDIRECTS])(
				'should keep the link when the client rejects the request with the reason %s',
				async (reason) => {
					const { job, signal } = setupJob(buildExport(`${link}\nVideo.mp4`));
					httpClient.requestFilePage.mockRejectedValueOnce(new BoardImportJobRejectedError(reason));

					const result = await service.readBoard(job, signal);

					expect(getFiles(result)).toEqual([
						{ type: IntermediateElementType.FILE, name: 'Video.mp4', caption: 'Video.mp4', url: link },
					]);
				}
			);
		});

		describe('when the request fails with an error that a new attempt can solve', () => {
			const setup = () => {
				const { job, signal } = setupJob(buildExport('https://www.edumaps.de/file/123.mp4/key'));
				const error = new Error('Request to the source failed');
				httpClient.requestFilePage.mockRejectedValueOnce(error);

				return { job, signal, error };
			};

			it('should reject with this error', async () => {
				const { job, signal, error } = setup();

				const result = await readBoardError(job, signal);

				expect(result).toBe(error);
			});
		});

		describe('when the boxes have files of several kinds', () => {
			const setup = () => {
				const audioLink = 'https://www.edumaps.de/file/1.mp3/key';
				const imageLink = 'https://www.edumaps.de/file/3.png/key';
				const pdfLink = 'https://www.edumaps.de/file/5.pdf/key';
				const libraryAudio = 'https://playout.edumaps.de/mp3/4.mp3';
				const { job, signal } = setupJob(
					buildExport(`${audioLink}\n\n${imageLink}\n\n${pdfLink}`, `${libraryAudio}\n\n${audioLink}`)
				);
				httpClient.requestFilePage.mockResolvedValue({
					status: 200,
					url: audioLink,
					body: buildPlayerPage('/u/1/1.mp3'),
				});
				const audioAddress = 'https://www.edumaps.de/u/1/1.mp3';
				const expectedAddresses = [audioAddress, imageLink, pdfLink, libraryAudio, audioAddress];

				return { job, signal, audioLink, expectedAddresses };
			};

			it('should keep the address of an image or PDF without a request', async () => {
				const { job, signal, expectedAddresses } = setup();

				const result = await service.readBoard(job, signal);

				expect(getFiles(result).map((file) => file.url)).toEqual(expectedAddresses);
			});

			it('should request each link of an uploaded file one time and no image or PDF', async () => {
				const { job, signal, audioLink } = setup();

				await service.readBoard(job, signal);

				expect(httpClient.requestFilePage.mock.calls.map(([request]) => request.url)).toEqual([audioLink]);
			});
		});

		describe('when the export has no uploaded file', () => {
			it('should send no request', async () => {
				const { job, signal } = setupJob(buildExport('Text\n\nhttps://playout.edumaps.de/mp3/4.mp3'));

				await service.readBoard(job, signal);

				expect(httpClient.requestFilePage).not.toHaveBeenCalled();
			});
		});

		describe('when the job has no content', () => {
			const setup = () => {
				const { job, signal } = setupJob(undefined);

				return { job, signal };
			};

			it('should reject the job', async () => {
				const { job, signal } = setup();

				const error = await readBoardError(job, signal);

				expect(job.source.content).toBeUndefined();
				expectNotReadable(error);
			});
		});

		describe('when the job has a link and no content', () => {
			const setup = () => {
				const job = boardImportJobFactory.build({
					source: { type: BOARD_IMPORT_EDUMAPS_SOURCE_TYPE, link: 'https://www.edumaps.de/1/2/x/y' },
				});

				return { job, signal: new AbortController().signal };
			};

			it('should reject the job', async () => {
				const { job, signal } = setup();

				const error = await readBoardError(job, signal);

				expectNotReadable(error);
			});
		});

		describe('when the content of the job is not an export', () => {
			it.each([
				'not json',
				'[]',
				JSON.stringify({ formatversion: 1, mapdata: { title: boardTitle } }),
				JSON.stringify({ formatversion: 2, mapdata: {} }),
			])('should reject the job for "%s"', async (content) => {
				const { job, signal } = setupJob(content);

				const error = await readBoardError(job, signal);

				expectNotReadable(error);
			});
		});
	});

	describe('readSummary', () => {
		describe('when the board is readable', () => {
			const setup = () => {
				const content = readEdumapsFixture('export-pinboard.json');
				const { job, signal } = setupJob(content);
				const { paths } = JSON.parse(content) as { paths: { boxes: unknown[] }[] };
				const sectionCount = paths.length;
				const cardCount = paths.reduce((count, path) => count + path.boxes.length, 0);

				return { source: job.source, signal, sectionCount, cardCount };
			};

			it('should return the title and the numbers of the fixture', async () => {
				const { source, signal, sectionCount, cardCount } = setup();

				const result = await service.readSummary(source, signal);

				expect(result).toEqual({ title: boardTitle, sectionCount, cardCount });
			});

			it('should send no request', async () => {
				const { source, signal } = setup();

				await service.readSummary(source, signal);

				expect(httpClient.requestFilePage).not.toHaveBeenCalled();
				expect(httpClient.request).not.toHaveBeenCalled();
			});
		});

		describe('when the board has a format without columns', () => {
			const setup = () => {
				const content = readEdumapsFixture('export-sticker-wall.json');
				const { job, signal } = setupJob(content);
				const { mapdata, paths } = JSON.parse(content) as {
					mapdata: { title: string };
					paths: { boxes: unknown[] }[];
				};
				const cardCount = paths.reduce((count, path) => count + path.boxes.length, 0);

				return { source: job.source, signal, title: mapdata.title, cardCount };
			};

			it('should return one section', async () => {
				const { source, signal, title, cardCount } = setup();

				const result = await service.readSummary(source, signal);

				expect(result).toEqual({ title, sectionCount: 1, cardCount });
			});
		});

		describe.each([
			['has no content', undefined],
			['is no export', 'no export'],
		])('when the content %s', (_name, content) => {
			const setup = () => {
				const { job, signal } = setupJob(content);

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
