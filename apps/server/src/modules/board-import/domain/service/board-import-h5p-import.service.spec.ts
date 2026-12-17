import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { Logger } from '@infra/logger';
import { ObjectId } from '@mikro-orm/mongodb';
import { HttpStatus } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { axiosErrorFactory } from '@testing/factory/axios-error.factory';
import { axiosResponseFactory } from '@testing/factory/axios-response.factory';
import { Readable } from 'node:stream';
import { text } from 'node:stream/consumers';
import {
	BOARD_IMPORT_CONFIG_TOKEN,
	BOARD_IMPORT_H5P_CONFIG_TOKEN,
	BoardImportConfig,
	BoardImportH5pConfig,
} from '../../board-import.config';
import { boardImportJobFactory } from '../../testing';
import { BoardImportJobRejectedError } from '../error';
import { BoardImportJobLogReason, PlannedElementType, type PlannedFileElement } from '../type';
import { type BoardImportH5pPackage, BoardImportH5pClientService } from './board-import-h5p-client.service';
import { BoardImportH5pImportService } from './board-import-h5p-import.service';
import { BoardImportSourceHttpClientService } from './board-import-source-http-client.service';
import { type BoardImportUserSession } from './board-import-user-session';

describe(BoardImportH5pImportService.name, () => {
	let module: TestingModule;
	let service: BoardImportH5pImportService;
	let httpClient: DeepMocked<BoardImportSourceHttpClientService>;
	let h5pClient: DeepMocked<BoardImportH5pClientService>;
	let logger: DeepMocked<Logger>;
	const config = new BoardImportConfig();
	const h5pConfig = new BoardImportH5pConfig();
	const MILLISECONDS_PER_MINUTE = 60 * 1000;

	beforeAll(async () => {
		module = await Test.createTestingModule({
			providers: [
				BoardImportH5pImportService,
				{ provide: BoardImportSourceHttpClientService, useValue: createMock<BoardImportSourceHttpClientService>() },
				{ provide: BoardImportH5pClientService, useValue: createMock<BoardImportH5pClientService>() },
				{ provide: BOARD_IMPORT_CONFIG_TOKEN, useValue: config },
				{ provide: BOARD_IMPORT_H5P_CONFIG_TOKEN, useValue: h5pConfig },
				{ provide: Logger, useValue: createMock<Logger>() },
			],
		}).compile();

		service = module.get(BoardImportH5pImportService);
		httpClient = module.get(BoardImportSourceHttpClientService);
		h5pClient = module.get(BoardImportH5pClientService);
		logger = module.get(Logger);
	});

	afterAll(async () => {
		await module.close();
	});

	afterEach(() => {
		jest.useRealTimers();
		jest.resetAllMocks();
	});

	const setupImport = (props: { startedAt?: Date; sizeInBytes?: number } = {}) => {
		const job = boardImportJobFactory.build({ attempts: 1, startedAt: props.startedAt ?? new Date() });
		const token = 'token';
		const jobAbortController = new AbortController();
		const session = createMock<BoardImportUserSession>({ signal: jobAbortController.signal });
		session.call.mockImplementation((request) => request(token));
		const elementId = new ObjectId().toHexString();
		const contentId = new ObjectId().toHexString();
		const file: PlannedFileElement = {
			type: PlannedElementType.FILE,
			url: 'https://files.source.example/attachments/1.h5p?signature=secret',
			name: 'exercise.h5p',
			isH5p: true,
			...(props.sizeInBytes !== undefined && { sizeInBytes: props.sizeInBytes }),
		};
		const content = 'content';
		const data = Readable.from([Buffer.from(content)]);
		const sourceFile = { data, sizeInBytes: content.length };
		const h5pPackage: BoardImportH5pPackage = { library: 'H5P.Flashcards 1.7', params: {}, metadata: {} };

		return {
			job,
			token,
			session,
			jobAbortController,
			elementId,
			contentId,
			file,
			content,
			data,
			sourceFile,
			h5pPackage,
		};
	};

	describe('canImport', () => {
		it('should return true for a file within the limits', () => {
			const { job, file, session } = setupImport();

			const result = service.canImport(job, file, session);

			expect(result).toBe(true);
		});

		it('should return false when the source names a size above the limit', () => {
			const { job, file, session } = setupImport({ sizeInBytes: h5pConfig.maxSizeInBytes + 1 });

			const result = service.canImport(job, file, session);

			expect(result).toBe(false);
		});

		it('should return false when the time for the files of the job is over', () => {
			const startedAt = new Date(Date.now() - config.jobFileTransferTimeInMinutes * MILLISECONDS_PER_MINUTE);
			const { job, file, session } = setupImport({ startedAt });

			const result = service.canImport(job, file, session);

			expect(result).toBe(false);
		});

		describe('when the board has no H5P elements', () => {
			const setup = () => {
				const result = setupImport();
				h5pConfig.featureColumnBoardH5pEnabled = false;

				return result;
			};

			afterEach(() => {
				h5pConfig.featureColumnBoardH5pEnabled = true;
			});

			it('should return false', () => {
				const { job, file, session } = setup();

				const result = service.canImport(job, file, session);

				expect(result).toBe(false);
			});
		});
	});

	describe('import', () => {
		describe('when the H5P service accepts and saves the file', () => {
			const setup = () => {
				const result = setupImport();
				httpClient.requestFileWithSize.mockResolvedValueOnce(result.sourceFile);
				h5pClient.uploadPackage.mockResolvedValueOnce(result.h5pPackage);
				h5pClient.createContent.mockResolvedValueOnce(result.contentId);

				return result;
			};

			it('should return the ID of the content', async () => {
				const { job, session, elementId, contentId, file } = setup();

				const result = await service.import(job, elementId, file, session);

				expect(result).toBe(contentId);
			});

			it('should load the file as a file of the source, with the size limit of an H5P file', async () => {
				const { job, session, elementId, file } = setup();

				await service.import(job, elementId, file, session);

				expect(httpClient.requestFileWithSize).toHaveBeenCalledWith({
					url: file.url,
					sourceType: job.source.type,
					signal: expect.any(AbortSignal),
					maxSizeInBytes: h5pConfig.maxSizeInBytes,
				});
			});

			it('should upload the stream and save the content for the element with the token of the user', async () => {
				const { job, token, session, elementId, file, sourceFile, h5pPackage } = setup();

				await service.import(job, elementId, file, session);

				expect(h5pClient.uploadPackage).toHaveBeenCalledWith(
					token,
					sourceFile.data,
					sourceFile.sizeInBytes,
					expect.any(AbortSignal)
				);
				expect(h5pClient.createContent).toHaveBeenCalledWith(token, elementId, h5pPackage, expect.any(AbortSignal));
			});

			it('should end the stream of the file', async () => {
				const { job, session, elementId, file, data } = setup();

				await service.import(job, elementId, file, session);

				expect(data.destroyed).toBe(true);
			});
		});

		describe('when the source names no size of the file', () => {
			const setup = () => {
				const result = setupImport();
				httpClient.requestFileWithSize.mockResolvedValueOnce({ data: result.data });
				let uploadedContent: Promise<string> = Promise.resolve('');
				h5pClient.uploadPackage.mockImplementationOnce((_token, uploadData) => {
					uploadedContent = text(uploadData);

					return Promise.resolve(result.h5pPackage);
				});
				h5pClient.createContent.mockResolvedValueOnce(result.contentId);

				return { ...result, getUploadedContent: () => uploadedContent };
			};

			it('should upload the content of the file with its size', async () => {
				const { job, token, session, elementId, contentId, file, content, getUploadedContent } = setup();

				const result = await service.import(job, elementId, file, session);

				expect(result).toBe(contentId);
				expect(h5pClient.uploadPackage).toHaveBeenCalledWith(
					token,
					expect.any(Readable),
					content.length,
					expect.any(AbortSignal)
				);
				await expect(getUploadedContent()).resolves.toEqual(content);
			});
		});

		describe('when the source names a size above the limit', () => {
			it('should return no content and send no request', async () => {
				const { job, session, elementId, file } = setupImport({ sizeInBytes: h5pConfig.maxSizeInBytes + 1 });

				const result = await service.import(job, elementId, file, session);

				expect(result).toBeUndefined();
				expect(session.call).not.toHaveBeenCalled();
			});
		});

		describe('when the time for the files of the job is over', () => {
			it('should return no content and send no request', async () => {
				const startedAt = new Date(Date.now() - config.jobFileTransferTimeInMinutes * MILLISECONDS_PER_MINUTE);
				const { job, session, elementId, file } = setupImport({ startedAt });

				const result = await service.import(job, elementId, file, session);

				expect(result).toBeUndefined();
				expect(session.call).not.toHaveBeenCalled();
			});
		});

		describe('when the H5P service does not accept the file', () => {
			const setup = () => {
				const result = setupImport();
				const error = axiosErrorFactory.build({
					response: axiosResponseFactory.build({ status: HttpStatus.INTERNAL_SERVER_ERROR }),
				});
				httpClient.requestFileWithSize.mockResolvedValueOnce(result.sourceFile);
				h5pClient.uploadPackage.mockRejectedValueOnce(error);

				return result;
			};

			it('should return no content and save nothing', async () => {
				const { job, session, elementId, file } = setup();

				const result = await service.import(job, elementId, file, session);

				expect(result).toBeUndefined();
				expect(h5pClient.createContent).not.toHaveBeenCalled();
			});

			it('should end the stream of the file', async () => {
				const { job, session, elementId, file, data } = setup();

				await service.import(job, elementId, file, session);

				expect(data.destroyed).toBe(true);
			});

			it('should try the H5P service again for the next file', async () => {
				const { job, session, elementId, file } = setup();

				await service.import(job, elementId, file, session);
				const result = service.canImport(job, file, session);

				expect(result).toBe(true);
			});

			it('should log the status without the address of the file', async () => {
				const { job, session, elementId, file } = setup();

				await service.import(job, elementId, file, session);

				expect(logger.info).toHaveBeenCalledWith(
					'Board import H5P file not imported through the H5P service',
					expect.objectContaining({ jobId: job.id, status: HttpStatus.INTERNAL_SERVER_ERROR })
				);
				expect(JSON.stringify(logger.info.mock.calls)).not.toContain('files.source.example');
			});
		});

		describe('when the H5P service does not save the content', () => {
			it('should return no content', async () => {
				const { job, session, elementId, file, sourceFile, h5pPackage } = setupImport();
				httpClient.requestFileWithSize.mockResolvedValueOnce(sourceFile);
				h5pClient.uploadPackage.mockResolvedValueOnce(h5pPackage);
				h5pClient.createContent.mockRejectedValueOnce(new Error('The H5P service gave no content ID'));

				const result = await service.import(job, elementId, file, session);

				expect(result).toBeUndefined();
			});
		});

		describe('when the source does not give the file', () => {
			it('should return no content', async () => {
				const { job, session, elementId, file } = setupImport();
				const error = new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_FILE_NOT_READABLE);
				httpClient.requestFileWithSize.mockRejectedValueOnce(error);

				const result = await service.import(job, elementId, file, session);

				expect(result).toBeUndefined();
				expect(h5pClient.uploadPackage).not.toHaveBeenCalled();
			});
		});

		describe('when the H5P service needs more time than one H5P file can have', () => {
			it('should abort the request and return no content', async () => {
				jest.useFakeTimers();
				const { job, session, elementId, file, sourceFile } = setupImport({ startedAt: new Date() });
				httpClient.requestFileWithSize.mockResolvedValueOnce(sourceFile);
				h5pClient.uploadPackage.mockImplementationOnce(
					(_token, _data, _sizeInBytes, signal) =>
						new Promise((_resolve, reject) => {
							signal.addEventListener('abort', () => reject(new Error('canceled')));
						})
				);

				const promise = service.import(job, elementId, file, session);
				await jest.advanceTimersByTimeAsync(h5pConfig.maxDurationInSeconds * 1000);
				const result = await promise;

				expect(result).toBeUndefined();
				expect(logger.info).toHaveBeenCalledWith(
					expect.any(String),
					expect.objectContaining({ isTimeLimitReached: true })
				);
			});

			it('should not try the H5P service again in the same attempt', async () => {
				jest.useFakeTimers();
				const { job, session, elementId, file, sourceFile } = setupImport({ startedAt: new Date() });
				httpClient.requestFileWithSize.mockResolvedValueOnce(sourceFile);
				h5pClient.uploadPackage.mockImplementationOnce(
					(_token, _data, _sizeInBytes, signal) =>
						new Promise((_resolve, reject) => {
							signal.addEventListener('abort', () => reject(new Error('canceled')));
						})
				);

				const promise = service.import(job, elementId, file, session);
				await jest.advanceTimersByTimeAsync(h5pConfig.maxDurationInSeconds * 1000);
				await promise;
				const canImport = service.canImport(job, file, session);
				const result = await service.import(job, elementId, file, session);

				expect(canImport).toBe(false);
				expect(result).toBeUndefined();
				expect(httpClient.requestFileWithSize).toHaveBeenCalledTimes(1);
			});

			it('should try the H5P service again in a new attempt', async () => {
				jest.useFakeTimers();
				const { job, session, elementId, file, sourceFile } = setupImport({ startedAt: new Date() });
				const { session: newSession } = setupImport();
				httpClient.requestFileWithSize.mockResolvedValueOnce(sourceFile);
				h5pClient.uploadPackage.mockImplementationOnce(
					(_token, _data, _sizeInBytes, signal) =>
						new Promise((_resolve, reject) => {
							signal.addEventListener('abort', () => reject(new Error('canceled')));
						})
				);

				const promise = service.import(job, elementId, file, session);
				await jest.advanceTimersByTimeAsync(h5pConfig.maxDurationInSeconds * 1000);
				await promise;
				const result = service.canImport(job, file, newSession);

				expect(result).toBe(true);
			});
		});

		describe('when the token of the user is not valid', () => {
			it('should reject with the error, so that the attempt ends', async () => {
				const { job, session, elementId, file, sourceFile } = setupImport();
				const error = axiosErrorFactory.build({
					response: axiosResponseFactory.build({ status: HttpStatus.UNAUTHORIZED }),
				});
				httpClient.requestFileWithSize.mockResolvedValueOnce(sourceFile);
				h5pClient.uploadPackage.mockRejectedValueOnce(error);

				await expect(service.import(job, elementId, file, session)).rejects.toBe(error);
			});
		});

		describe('when the job ends during the import', () => {
			it('should reject with the error, so that the attempt ends', async () => {
				const { job, session, jobAbortController, elementId, file, sourceFile } = setupImport();
				const error = new Error('canceled');
				httpClient.requestFileWithSize.mockResolvedValueOnce(sourceFile);
				h5pClient.uploadPackage.mockImplementationOnce(() => {
					jobAbortController.abort();

					return Promise.reject(error);
				});

				await expect(service.import(job, elementId, file, session)).rejects.toBe(error);
			});
		});
	});
});
