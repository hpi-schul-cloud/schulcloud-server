import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { JwtPayloadVo } from '@infra/auth-guard';
import {
	FileRecordParentType,
	type FileRecordResponse,
	FilesStorageClientAdapter,
	StorageLocation,
} from '@infra/common-cartridge-clients';
import { Logger } from '@infra/logger';
import { ObjectId } from '@mikro-orm/mongodb';
import { HttpStatus } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { axiosErrorFactory } from '@testing/factory/axios-error.factory';
import { axiosResponseFactory } from '@testing/factory/axios-response.factory';
import AdmZip from 'adm-zip';
import { Readable } from 'node:stream';
import {
	BOARD_IMPORT_CONFIG_TOKEN,
	BOARD_IMPORT_FILE_CONFIG_TOKEN,
	BoardImportConfig,
	BoardImportFileConfig,
} from '../../board-import.config';
import { boardImportJobFactory } from '../../testing';
import {
	BoardImportJobRejectedError,
	BoardImportSourceFileTooLargeError,
	BoardImportSourceTemporaryError,
} from '../error';
import {
	BoardImportFileTransferFailure,
	BoardImportJobLogReason,
	PlannedElementType,
	type PlannedFileElement,
} from '../type';
import { BoardImportFileTransferService } from './board-import-file-transfer.service';
import { BoardImportSourceHttpClientService } from './board-import-source-http-client.service';
import { type BoardImportUserSession } from './board-import-user-session';

describe(BoardImportFileTransferService.name, () => {
	let module: TestingModule;
	let service: BoardImportFileTransferService;
	let httpClient: DeepMocked<BoardImportSourceHttpClientService>;
	let filesStorageClient: DeepMocked<FilesStorageClientAdapter>;
	let logger: DeepMocked<Logger>;
	const config = new BoardImportConfig();
	const fileConfig = new BoardImportFileConfig();
	const MILLISECONDS_PER_MINUTE = 60 * 1000;

	beforeAll(async () => {
		module = await Test.createTestingModule({
			providers: [
				BoardImportFileTransferService,
				{ provide: BoardImportSourceHttpClientService, useValue: createMock<BoardImportSourceHttpClientService>() },
				{ provide: FilesStorageClientAdapter, useValue: createMock<FilesStorageClientAdapter>() },
				{ provide: BOARD_IMPORT_CONFIG_TOKEN, useValue: config },
				{ provide: BOARD_IMPORT_FILE_CONFIG_TOKEN, useValue: fileConfig },
				{ provide: Logger, useValue: createMock<Logger>() },
			],
		}).compile();

		service = module.get(BoardImportFileTransferService);
		httpClient = module.get(BoardImportSourceHttpClientService);
		filesStorageClient = module.get(FilesStorageClientAdapter);
		logger = module.get(Logger);
	});

	afterAll(async () => {
		await module.close();
	});

	afterEach(() => {
		jest.useRealTimers();
		jest.restoreAllMocks();
		jest.resetAllMocks();
	});

	const setupTransfer = (jobProps: { attempts?: number; startedAt?: Date } = {}, sizeInBytes?: number) => {
		const job = boardImportJobFactory.build({ attempts: 1, startedAt: new Date(), ...jobProps });
		const token = 'token';
		const schoolId = new ObjectId().toHexString();
		jest.spyOn(JwtPayloadVo, 'fromJwtToken').mockReturnValue(createMock<JwtPayloadVo>({ schoolId }));
		const jobAbortController = new AbortController();
		const session = createMock<BoardImportUserSession>({ signal: jobAbortController.signal });
		session.call.mockImplementation((request) => request(token));
		const elementId = new ObjectId().toHexString();
		const file: PlannedFileElement = {
			type: PlannedElementType.FILE,
			url: 'https://files.source.example/attachments/1?signature=secret',
			name: 'photo.jpg',
			mimeType: 'image/jpeg',
			...(sizeInBytes !== undefined && { sizeInBytes }),
		};
		const data = Readable.from(['content']);

		return { job, token, schoolId, session, jobAbortController, elementId, file, data };
	};

	const mockUploadUntilAbort = (): void => {
		filesStorageClient.uploadStream.mockImplementationOnce(
			(_token, _schoolId, _location, _parentId, _parentType, _file, signal) =>
				new Promise((_resolve, reject) => {
					signal?.addEventListener('abort', () => reject(new Error('canceled')));
				})
		);
	};

	describe('transfer', () => {
		describe('when the source gives the file and the file storage accepts it', () => {
			const setup = () => {
				const result = setupTransfer();
				httpClient.requestFile.mockResolvedValueOnce(result.data);

				return result;
			};

			it('should load the file from the source of the job', async () => {
				const { session, elementId, file, job } = setup();

				await service.transfer(job, elementId, file, session);

				expect(httpClient.requestFile).toHaveBeenCalledWith({
					url: file.url,
					sourceType: job.source.type,
					signal: expect.any(AbortSignal),
					maxSizeInBytes: fileConfig.maxSizeInBytes,
				});
			});

			it('should send the stream of the source as a file of the element in the school of the user', async () => {
				const { token, schoolId, session, elementId, file, job, data } = setup();

				await service.transfer(job, elementId, file, session);

				expect(filesStorageClient.uploadStream).toHaveBeenCalledWith(
					token,
					schoolId,
					StorageLocation.SCHOOL,
					elementId,
					FileRecordParentType.BOARDNODES,
					{ data, name: file.name, mimeType: file.mimeType },
					expect.any(AbortSignal)
				);
			});

			it('should resolve without a failure', async () => {
				const { session, elementId, file, job } = setup();

				const result = await service.transfer(job, elementId, file, session);

				expect(result).toEqual({});
			});

			it('should close the stream of the source', async () => {
				const { session, elementId, file, job, data } = setup();

				await service.transfer(job, elementId, file, session);

				expect(data.destroyed).toBe(true);
			});
		});

		describe('when the source rejects the request', () => {
			const setup = () => {
				const result = setupTransfer();
				const error = new Error('rejected');
				httpClient.requestFile.mockRejectedValueOnce(error);

				return { ...result, error };
			};

			it('should pass the error and send nothing to the file storage', async () => {
				const { session, elementId, file, job, error } = setup();

				await expect(service.transfer(job, elementId, file, session)).rejects.toBe(error);

				expect(filesStorageClient.uploadStream).not.toHaveBeenCalled();
			});
		});

		describe('when the file storage rejects the upload', () => {
			const setup = () => {
				const result = setupTransfer();
				const error = new Error('upload failed');
				httpClient.requestFile.mockResolvedValueOnce(result.data);
				filesStorageClient.uploadStream.mockRejectedValueOnce(error);

				return { ...result, error };
			};

			it('should pass the error and close the stream of the source', async () => {
				const { session, elementId, file, job, data, error } = setup();

				await expect(service.transfer(job, elementId, file, session)).rejects.toBe(error);

				expect(data.destroyed).toBe(true);
			});

			it('should end the stream of the source with an error, so that the form data ends the upload request', async () => {
				const { session, elementId, file, job, data, error } = setup();

				await expect(service.transfer(job, elementId, file, session)).rejects.toBe(error);

				expect(data.errored).toBeInstanceOf(Error);
			});
		});

		describe('when the file storage refuses the file for good', () => {
			const setup = () => {
				const result = setupTransfer();
				const error = axiosErrorFactory.build({
					response: axiosResponseFactory.build({ status: HttpStatus.PAYLOAD_TOO_LARGE }),
				});
				httpClient.requestFile.mockResolvedValueOnce(result.data);
				filesStorageClient.uploadStream.mockRejectedValueOnce(error);

				return result;
			};

			it('should resolve with the failure that the file is refused', async () => {
				const { session, elementId, file, job } = setup();

				const result = await service.transfer(job, elementId, file, session);

				expect(result).toEqual({ failure: BoardImportFileTransferFailure.REFUSED });
			});
		});

		describe.each([HttpStatus.REQUEST_TIMEOUT, HttpStatus.TOO_MANY_REQUESTS, HttpStatus.BAD_GATEWAY])(
			'when the file storage answers with the temporary status %s',
			(status) => {
				const setup = () => {
					const result = setupTransfer();
					const error = axiosErrorFactory.build({ response: axiosResponseFactory.build({ status }) });
					httpClient.requestFile.mockResolvedValueOnce(result.data);
					filesStorageClient.uploadStream.mockRejectedValueOnce(error);

					return { ...result, error };
				};

				it('should pass the error', async () => {
					const { session, elementId, file, job, error } = setup();

					await expect(service.transfer(job, elementId, file, session)).rejects.toBe(error);
				});
			}
		);

		describe('when the stream of the source fails during the upload', () => {
			const setup = () => {
				const result = setupTransfer();
				httpClient.requestFile.mockResolvedValueOnce(result.data);
				filesStorageClient.uploadStream.mockImplementationOnce(() => {
					result.data.destroy(new Error(`request to ${result.file.url} failed`));

					return Promise.reject(new Error('canceled'));
				});

				return result;
			};

			it('should reject with a temporary error that does not contain the address of the file', async () => {
				const { session, elementId, file, job } = setup();

				const result = service.transfer(job, elementId, file, session);

				await expect(result).rejects.toThrow(BoardImportSourceTemporaryError);
				await expect(result).rejects.toHaveProperty('detail', 'file stream failed');
				await expect(result).rejects.not.toThrow(file.url);
			});
		});

		describe('when the stream of the source fails with a code of Node.js during the upload', () => {
			const setup = () => {
				const result = setupTransfer();
				const code = 'ECONNRESET';
				const streamError = Object.assign(new Error(`request to ${result.file.url} failed`), { code });
				httpClient.requestFile.mockResolvedValueOnce(result.data);
				filesStorageClient.uploadStream.mockImplementationOnce(() => {
					result.data.destroy(streamError);

					return Promise.reject(new Error('canceled'));
				});

				return { ...result, code };
			};

			it('should reject with a temporary error that contains the code', async () => {
				const { session, elementId, file, job, code } = setup();

				const result = service.transfer(job, elementId, file, session);

				await expect(result).rejects.toHaveProperty('detail', `file stream failed with ${code}`);
				await expect(result).rejects.not.toThrow(file.url);
			});
		});

		describe('when the stream of the source fails with a temporary error during the upload', () => {
			const setup = () => {
				const result = setupTransfer();
				const streamError = new BoardImportSourceTemporaryError('no data within the request timeout');
				httpClient.requestFile.mockResolvedValueOnce(result.data);
				filesStorageClient.uploadStream.mockImplementationOnce(() => {
					result.data.destroy(streamError);

					return Promise.reject(new Error('canceled'));
				});

				return { ...result, streamError };
			};

			it('should reject with the error of the stream', async () => {
				const { session, elementId, file, job, streamError } = setup();

				const result = service.transfer(job, elementId, file, session);

				await expect(result).rejects.toBe(streamError);
			});
		});

		describe('when the source names a size above the limit', () => {
			const setup = () => {
				const result = setupTransfer({}, fileConfig.maxSizeInBytes + 1);

				return result;
			};

			it('should resolve with the failure that the file is too large and load nothing', async () => {
				const { session, elementId, file, job } = setup();

				const result = await service.transfer(job, elementId, file, session);

				expect(result).toEqual({ failure: BoardImportFileTransferFailure.TOO_LARGE });
				expect(httpClient.requestFile).not.toHaveBeenCalled();
			});
		});

		describe('when the source names a size at the limit', () => {
			const setup = () => {
				const result = setupTransfer({}, fileConfig.maxSizeInBytes);
				httpClient.requestFile.mockResolvedValueOnce(result.data);

				return result;
			};

			it('should transfer the file', async () => {
				const { session, elementId, file, job } = setup();

				const result = await service.transfer(job, elementId, file, session);

				expect(result).toEqual({});
			});
		});

		describe('when the answer of the source is above the size limit', () => {
			const setup = () => {
				const result = setupTransfer();
				httpClient.requestFile.mockRejectedValueOnce(new BoardImportSourceFileTooLargeError());

				return result;
			};

			it('should resolve with the failure that the file is too large', async () => {
				const { session, elementId, file, job } = setup();

				const result = await service.transfer(job, elementId, file, session);

				expect(result).toEqual({ failure: BoardImportFileTransferFailure.TOO_LARGE });
			});
		});

		describe('when the stream of the source goes above the size limit during the upload', () => {
			const setup = () => {
				const result = setupTransfer();
				httpClient.requestFile.mockResolvedValueOnce(result.data);
				filesStorageClient.uploadStream.mockImplementationOnce(() => {
					result.data.destroy(new BoardImportSourceFileTooLargeError());

					return Promise.reject(new Error('canceled'));
				});

				return result;
			};

			it('should resolve with the failure that the file is too large', async () => {
				const { session, elementId, file, job } = setup();

				const result = await service.transfer(job, elementId, file, session);

				expect(result).toEqual({ failure: BoardImportFileTransferFailure.TOO_LARGE });
			});
		});

		describe.each([
			BoardImportJobLogReason.SOURCE_FILE_NOT_READABLE,
			BoardImportJobLogReason.SOURCE_LINK_REJECTED,
			BoardImportJobLogReason.SOURCE_TOO_MANY_REDIRECTS,
		])('when the source does not give the file with the reason %s', (reason) => {
			const setup = () => {
				const result = setupTransfer();
				httpClient.requestFile.mockRejectedValueOnce(new BoardImportJobRejectedError(reason));

				return result;
			};

			it('should resolve with the failure that the file is not available', async () => {
				const { session, elementId, file, job } = setup();

				const result = await service.transfer(job, elementId, file, session);

				expect(result).toEqual({ failure: BoardImportFileTransferFailure.NOT_AVAILABLE });
			});

			it('should log the reason', async () => {
				const { session, elementId, file, job } = setup();

				await service.transfer(job, elementId, file, session);

				expect(logger.warning).toHaveBeenCalledWith('Board import file not available in the source', {
					jobId: job.id,
					reason,
				});
			});
		});

		describe('when the session rejects the job', () => {
			const setup = () => {
				const result = setupTransfer({ attempts: config.jobMaxAttempts });
				const error = new BoardImportJobRejectedError(BoardImportJobLogReason.BOARD_API_FORBIDDEN);
				result.session.call.mockRejectedValueOnce(error);

				return { ...result, error };
			};

			it('should pass the error', async () => {
				const { session, elementId, file, job, error } = setup();

				await expect(service.transfer(job, elementId, file, session)).rejects.toBe(error);
			});
		});

		describe('when the time for the files of the job is over', () => {
			const setup = () => {
				const startedAt = new Date(Date.now() - config.jobFileTransferTimeInMinutes * MILLISECONDS_PER_MINUTE);
				const result = setupTransfer({ startedAt });

				return result;
			};

			it('should resolve with the failure that the time is over and load nothing', async () => {
				const { session, elementId, file, job } = setup();

				const result = await service.transfer(job, elementId, file, session);

				expect(result).toEqual({ failure: BoardImportFileTransferFailure.TIME_LIMIT });
				expect(httpClient.requestFile).not.toHaveBeenCalled();
			});
		});

		describe('when the upload does not end in the time for one file', () => {
			const setup = () => {
				jest.useFakeTimers();
				const result = setupTransfer();
				httpClient.requestFile.mockResolvedValueOnce(result.data);
				mockUploadUntilAbort();
				const timeLimitInMs = fileConfig.maxTransferDurationInMinutes * MILLISECONDS_PER_MINUTE;

				return { ...result, timeLimitInMs };
			};

			it('should end the upload and resolve with the failure that the time is over', async () => {
				const { session, elementId, file, job, timeLimitInMs } = setup();

				const result = service.transfer(job, elementId, file, session);
				await jest.advanceTimersByTimeAsync(timeLimitInMs);

				await expect(result).resolves.toEqual({ failure: BoardImportFileTransferFailure.TIME_LIMIT });
			});
		});

		describe('when less time is left for the files of the job than for one file', () => {
			const setup = () => {
				jest.useFakeTimers();
				const remainingTimeInMs = MILLISECONDS_PER_MINUTE;
				const jobFileTransferTimeInMs = config.jobFileTransferTimeInMinutes * MILLISECONDS_PER_MINUTE;
				const startedAt = new Date(Date.now() - jobFileTransferTimeInMs + remainingTimeInMs);
				const result = setupTransfer({ startedAt });
				httpClient.requestFile.mockResolvedValueOnce(result.data);
				mockUploadUntilAbort();

				return { ...result, remainingTimeInMs };
			};

			it('should end the upload when the time for the files of the job is over', async () => {
				const { session, elementId, file, job, remainingTimeInMs } = setup();

				const result = service.transfer(job, elementId, file, session);
				await jest.advanceTimersByTimeAsync(remainingTimeInMs);

				await expect(result).resolves.toEqual({ failure: BoardImportFileTransferFailure.TIME_LIMIT });
			});
		});

		describe('when the job ends during the upload', () => {
			const setup = () => {
				const result = setupTransfer({ attempts: config.jobMaxAttempts });
				const error = new Error('canceled');
				httpClient.requestFile.mockResolvedValueOnce(result.data);
				filesStorageClient.uploadStream.mockImplementationOnce(
					(_token, _schoolId, _location, _parentId, _parentType, _file, signal) =>
						new Promise((_resolve, reject) => {
							signal?.addEventListener('abort', () => reject(error));
							result.jobAbortController.abort();
						})
				);

				return { ...result, error };
			};

			it('should end the upload and pass the error', async () => {
				const { session, elementId, file, job, error } = setup();

				await expect(service.transfer(job, elementId, file, session)).rejects.toBe(error);
			});
		});

		describe('when a temporary error occurs in the last permitted attempt', () => {
			const setup = () => {
				const result = setupTransfer({ attempts: config.jobMaxAttempts });
				httpClient.requestFile.mockRejectedValueOnce(new Error('Request to the source failed'));

				return result;
			};

			it('should resolve with the failure of the last attempt', async () => {
				const { session, elementId, file, job } = setup();

				const result = await service.transfer(job, elementId, file, session);

				expect(result).toEqual({ failure: BoardImportFileTransferFailure.LAST_ATTEMPT });
			});

			it('should log the kind of the error without its message', async () => {
				const { session, elementId, file, job } = setup();

				await service.transfer(job, elementId, file, session);

				expect(logger.warning).toHaveBeenCalledWith('Board import file transfer failed in the last attempt', {
					jobId: job.id,
					errorName: 'Error',
					status: undefined,
					code: undefined,
				});
			});
		});

		describe('when the file storage is not available in the last permitted attempt', () => {
			const setup = () => {
				const result = setupTransfer({ attempts: config.jobMaxAttempts });
				const status = HttpStatus.SERVICE_UNAVAILABLE;
				const error = axiosErrorFactory.build({ response: axiosResponseFactory.build({ status }) });
				httpClient.requestFile.mockResolvedValueOnce(result.data);
				filesStorageClient.uploadStream.mockRejectedValueOnce(error);

				return { ...result, error, status };
			};

			it('should log the status and the code of the error', async () => {
				const { session, elementId, file, job, error, status } = setup();

				const result = await service.transfer(job, elementId, file, session);

				expect(result).toEqual({ failure: BoardImportFileTransferFailure.LAST_ATTEMPT });
				expect(logger.warning).toHaveBeenCalledWith('Board import file transfer failed in the last attempt', {
					jobId: job.id,
					errorName: error.name,
					status,
					code: error.code,
				});
			});
		});

		describe('when the file storage does not accept the token in the last permitted attempt', () => {
			const setup = () => {
				const result = setupTransfer({ attempts: config.jobMaxAttempts });
				const error = axiosErrorFactory.build({
					response: axiosResponseFactory.build({ status: HttpStatus.UNAUTHORIZED }),
				});
				httpClient.requestFile.mockResolvedValueOnce(result.data);
				filesStorageClient.uploadStream.mockRejectedValueOnce(error);

				return { ...result, error };
			};

			it('should pass the error', async () => {
				const { session, elementId, file, job, error } = setup();

				await expect(service.transfer(job, elementId, file, session)).rejects.toBe(error);
			});
		});

		describe('when the file is an H5P file', () => {
			const setup = (content?: Buffer) => {
				const result = setupTransfer();
				const file: PlannedFileElement = { ...result.file, name: 'exercise.h5p', isH5p: true };
				const title = 'Title of the exercise';
				const zip = new AdmZip();
				zip.addFile('content/content.json', Buffer.from('{}'));
				zip.addFile('h5p.json', Buffer.from(JSON.stringify({ title })));
				const archive = content ?? zip.toBuffer();
				const data = Readable.from([archive.subarray(0, 40), archive.subarray(40)]);
				const uploadedChunks: Buffer[] = [];
				httpClient.requestFile.mockResolvedValueOnce(data);
				filesStorageClient.uploadStream.mockImplementationOnce(
					async (_token, _schoolId, _location, _id, _type, upload) => {
						const chunks: AsyncIterable<Buffer> = upload.data;
						for await (const chunk of chunks) {
							uploadedChunks.push(chunk);
						}

						return createMock<FileRecordResponse>();
					}
				);

				return { ...result, file, title, archive, data, uploadedChunks };
			};

			it('should resolve with the title that the file names', async () => {
				const { session, elementId, file, job, title } = setup();

				const result = await service.transfer(job, elementId, file, session);

				expect(result).toEqual({ title });
			});

			it('should send the data of the source to the file storage without a change', async () => {
				const { session, elementId, file, job, archive, uploadedChunks } = setup();

				await service.transfer(job, elementId, file, session);

				expect(Buffer.concat(uploadedChunks)).toEqual(archive);
			});

			it('should close the stream of the source', async () => {
				const { session, elementId, file, job, data } = setup();

				await service.transfer(job, elementId, file, session);

				expect(data.destroyed).toBe(true);
			});

			it('should resolve without a title when the file names no title', async () => {
				const content = Buffer.from('This is not an archive, but it has more bytes than a header');
				const { session, elementId, file, job, uploadedChunks } = setup(content);

				const result = await service.transfer(job, elementId, file, session);

				expect(result).toEqual({});
				expect(Buffer.concat(uploadedChunks)).toEqual(content);
			});
		});

		describe('when the stream of the source fails during the upload of an H5P file', () => {
			const setup = () => {
				const result = setupTransfer();
				const file: PlannedFileElement = { ...result.file, isH5p: true };
				httpClient.requestFile.mockResolvedValueOnce(result.data);
				filesStorageClient.uploadStream.mockImplementationOnce(
					(_token, _schoolId, _location, _id, _type, upload) =>
						new Promise((_resolve, reject) => {
							upload.data.once('error', () => reject(new Error('canceled')));
							result.data.destroy(new Error(`request to ${file.url} failed`));
						})
				);

				return { ...result, file };
			};

			it('should end the upload and reject with an error that does not contain the address of the file', async () => {
				const { session, elementId, file, job } = setup();

				const result = service.transfer(job, elementId, file, session);

				await expect(result).rejects.toThrow(BoardImportSourceTemporaryError);
				await expect(result).rejects.not.toThrow(file.url);
			});
		});

		describe('when the session sends the request a second time', () => {
			const setup = () => {
				const result = setupTransfer();
				const secondData = Readable.from(['content']);
				httpClient.requestFile.mockResolvedValueOnce(result.data).mockResolvedValueOnce(secondData);
				result.session.call.mockImplementation(async (request) => {
					await request('first-token').catch(() => undefined);
					const response = await request('second-token');

					return response;
				});
				filesStorageClient.uploadStream.mockRejectedValueOnce(new Error('unauthorized'));

				return { ...result, secondData };
			};

			it('should load the file from the source again for the second upload', async () => {
				const { session, elementId, file, job, data, secondData } = setup();

				await service.transfer(job, elementId, file, session);

				expect(filesStorageClient.uploadStream.mock.calls.map((call) => call[5].data)).toEqual([data, secondData]);
			});
		});
	});

	describe('transferText', () => {
		const setupText = (jobProps: { attempts?: number; startedAt?: Date } = {}) => {
			const result = setupTransfer(jobProps);
			const textUrl = 'https://files.source.example/p/pad/export/html';
			const text = '<strong>Text</strong> of the source';
			const write = jest.fn<Promise<void>, [string]>().mockResolvedValue(undefined);

			return { ...result, textUrl, text, write };
		};

		describe('when the source gives the text', () => {
			const setup = () => {
				const result = setupText();
				httpClient.requestFilePage.mockResolvedValueOnce({ status: 200, url: result.textUrl, body: result.text });

				return result;
			};

			it('should load the page from the source of the job with the size limit of a file', async () => {
				const { session, textUrl, job, write } = setup();

				await service.transferText(job, textUrl, session, write);

				expect(httpClient.requestFilePage).toHaveBeenCalledWith({
					url: textUrl,
					sourceType: job.source.type,
					signal: expect.any(AbortSignal),
					maxSizeInBytes: fileConfig.maxSizeInBytes,
				});
			});

			it('should write the text and resolve with no failure', async () => {
				const { session, textUrl, job, text, write } = setup();

				const result = await service.transferText(job, textUrl, session, write);

				expect(write.mock.calls).toEqual([[text]]);
				expect(result).toBeUndefined();
			});
		});

		describe('when the source gives no HTML page with the status 200', () => {
			const setup = () => {
				const result = setupText();
				httpClient.requestFilePage.mockResolvedValueOnce({ status: 404, url: result.textUrl });

				return result;
			};

			it('should resolve with the failure that the text is not available and write nothing', async () => {
				const { session, textUrl, job, write } = setup();

				const result = await service.transferText(job, textUrl, session, write);

				expect(result).toBe(BoardImportFileTransferFailure.NOT_AVAILABLE);
				expect(write).not.toHaveBeenCalled();
			});
		});

		describe('when the answer of the source is above the size limit', () => {
			const setup = () => {
				const result = setupText();
				httpClient.requestFilePage.mockRejectedValueOnce(
					new BoardImportJobRejectedError(BoardImportJobLogReason.SOURCE_RESPONSE_TOO_LARGE)
				);

				return result;
			};

			it('should resolve with the failure that the text is too large', async () => {
				const { session, textUrl, job, write } = setup();

				const result = await service.transferText(job, textUrl, session, write);

				expect(result).toBe(BoardImportFileTransferFailure.TOO_LARGE);
			});
		});

		describe('when the writer refuses the text for good', () => {
			const setup = () => {
				const result = setupText();
				httpClient.requestFilePage.mockResolvedValueOnce({ status: 200, url: result.textUrl, body: result.text });
				result.write.mockRejectedValueOnce(
					axiosErrorFactory.build({ response: axiosResponseFactory.build({ status: HttpStatus.CONFLICT }) })
				);

				return result;
			};

			it('should resolve with the failure that the text is refused', async () => {
				const { session, textUrl, job, write } = setup();

				const result = await service.transferText(job, textUrl, session, write);

				expect(result).toBe(BoardImportFileTransferFailure.REFUSED);
			});
		});

		describe('when the source is not available and the job has attempts left', () => {
			const setup = () => {
				const result = setupText();
				const error = new Error('Request to the source failed');
				httpClient.requestFilePage.mockRejectedValueOnce(error);

				return { ...result, error };
			};

			it('should pass the error', async () => {
				const { session, textUrl, job, error, write } = setup();

				await expect(service.transferText(job, textUrl, session, write)).rejects.toBe(error);
			});
		});

		describe('when the writer fails in the last permitted attempt', () => {
			const setup = () => {
				const result = setupText({ attempts: config.jobMaxAttempts });
				httpClient.requestFilePage.mockResolvedValueOnce({ status: 200, url: result.textUrl, body: result.text });
				result.write.mockRejectedValueOnce(new Error(`Board not available: ${result.text}`));

				return result;
			};

			it('should resolve with the failure of the last attempt', async () => {
				const { session, textUrl, job, write } = setup();

				const result = await service.transferText(job, textUrl, session, write);

				expect(result).toBe(BoardImportFileTransferFailure.LAST_ATTEMPT);
			});

			it('should log the failure without the text', async () => {
				const { session, textUrl, job, text, write } = setup();

				await service.transferText(job, textUrl, session, write);

				expect(logger.warning).toHaveBeenCalledTimes(1);
				expect(JSON.stringify(logger.warning.mock.calls)).not.toContain(text);
			});
		});

		describe('when the time for the files of the job is over', () => {
			const setup = () => {
				const jobFileTransferTimeInMs = config.jobFileTransferTimeInMinutes * MILLISECONDS_PER_MINUTE;
				const result = setupText({ startedAt: new Date(Date.now() - jobFileTransferTimeInMs) });

				return result;
			};

			it('should resolve with the failure that the time is over and load nothing', async () => {
				const { session, textUrl, job, write } = setup();

				const result = await service.transferText(job, textUrl, session, write);

				expect(result).toBe(BoardImportFileTransferFailure.TIME_LIMIT);
				expect(httpClient.requestFilePage).not.toHaveBeenCalled();
			});
		});
	});

	describe('transferIfMissing', () => {
		const buildRecord = (isUploading?: boolean): FileRecordResponse => {
			const record = createMock<FileRecordResponse>({ id: new ObjectId().toHexString(), isUploading });

			return record;
		};

		describe('when the element has a complete file', () => {
			const setup = () => {
				const result = setupTransfer();
				filesStorageClient.list.mockResolvedValueOnce([buildRecord(true), buildRecord()]);

				return result;
			};

			it('should read the files of the element in the school of the user', async () => {
				const { token, schoolId, session, elementId, file, job } = setup();

				await service.transferIfMissing(job, elementId, file, session);

				expect(filesStorageClient.list).toHaveBeenCalledWith(
					token,
					schoolId,
					StorageLocation.SCHOOL,
					elementId,
					FileRecordParentType.BOARDNODES
				);
			});

			it('should resolve without a failure and transfer and delete nothing', async () => {
				const { session, elementId, file, job } = setup();

				const result = await service.transferIfMissing(job, elementId, file, session);

				expect(result).toEqual({});
				expect(httpClient.requestFile).not.toHaveBeenCalled();
				expect(filesStorageClient.uploadStream).not.toHaveBeenCalled();
				expect(filesStorageClient.deleteFile).not.toHaveBeenCalled();
			});
		});

		describe('when the element has only a file of an upload that stopped', () => {
			const setup = () => {
				const result = setupTransfer();
				const record = buildRecord(true);
				filesStorageClient.list.mockResolvedValueOnce([record]);
				httpClient.requestFile.mockResolvedValueOnce(result.data);

				return { ...result, record };
			};

			it('should delete that file before it transfers the file', async () => {
				const { token, session, elementId, file, job, record } = setup();

				const result = await service.transferIfMissing(job, elementId, file, session);

				expect(result).toEqual({});
				expect(filesStorageClient.deleteFile.mock.calls).toEqual([[token, record.id]]);
				expect(filesStorageClient.deleteFile.mock.invocationCallOrder[0]).toBeLessThan(
					filesStorageClient.uploadStream.mock.invocationCallOrder[0]
				);
			});
		});

		describe('when the file storage has already removed the file of an upload that stopped', () => {
			const setup = () => {
				const result = setupTransfer();
				const error = axiosErrorFactory.build({
					response: axiosResponseFactory.build({ status: HttpStatus.NOT_FOUND }),
				});
				filesStorageClient.list.mockResolvedValueOnce([buildRecord(true)]);
				filesStorageClient.deleteFile.mockRejectedValueOnce(error);
				httpClient.requestFile.mockResolvedValueOnce(result.data);

				return result;
			};

			it('should transfer the file', async () => {
				const { session, elementId, file, job } = setup();

				const result = await service.transferIfMissing(job, elementId, file, session);

				expect(result).toEqual({});
				expect(filesStorageClient.uploadStream).toHaveBeenCalledTimes(1);
			});
		});

		describe('when the file storage cannot delete the file of an upload that stopped', () => {
			const setup = () => {
				const result = setupTransfer();
				const error = axiosErrorFactory.build({
					response: axiosResponseFactory.build({ status: HttpStatus.BAD_GATEWAY }),
				});
				filesStorageClient.list.mockResolvedValueOnce([buildRecord(true)]);
				filesStorageClient.deleteFile.mockRejectedValueOnce(error);

				return { ...result, error };
			};

			it('should pass the error and transfer nothing', async () => {
				const { session, elementId, file, job, error } = setup();

				await expect(service.transferIfMissing(job, elementId, file, session)).rejects.toBe(error);
				expect(filesStorageClient.uploadStream).not.toHaveBeenCalled();
			});
		});

		describe('when the element has no file and the file storage refuses the file for good', () => {
			const setup = () => {
				const result = setupTransfer();
				const error = axiosErrorFactory.build({
					response: axiosResponseFactory.build({ status: HttpStatus.PAYLOAD_TOO_LARGE }),
				});
				filesStorageClient.list.mockResolvedValueOnce([]);
				httpClient.requestFile.mockResolvedValueOnce(result.data);
				filesStorageClient.uploadStream.mockRejectedValueOnce(error);

				return result;
			};

			it('should resolve with the failure that the file is refused', async () => {
				const { session, elementId, file, job } = setup();

				const result = await service.transferIfMissing(job, elementId, file, session);

				expect(result).toEqual({ failure: BoardImportFileTransferFailure.REFUSED });
			});
		});
	});
});
