import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { JwtPayloadVo } from '@infra/auth-guard';
import {
	FileRecordParentType,
	type FileRecordResponse,
	FilesStorageClientAdapter,
	StorageLocation,
} from '@infra/common-cartridge-clients';
import { ObjectId } from '@mikro-orm/mongodb';
import { HttpStatus } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { axiosErrorFactory } from '@testing/factory/axios-error.factory';
import { axiosResponseFactory } from '@testing/factory/axios-response.factory';
import { Readable } from 'node:stream';
import { PlannedElementType, type PlannedFileElement } from '../type';
import { BoardImportFileTransferService } from './board-import-file-transfer.service';
import { BoardImportSourceHttpClientService } from './board-import-source-http-client.service';
import { type BoardImportUserSession } from './board-import-user-session';

describe(BoardImportFileTransferService.name, () => {
	let module: TestingModule;
	let service: BoardImportFileTransferService;
	let httpClient: DeepMocked<BoardImportSourceHttpClientService>;
	let filesStorageClient: DeepMocked<FilesStorageClientAdapter>;

	beforeAll(async () => {
		module = await Test.createTestingModule({
			providers: [
				BoardImportFileTransferService,
				{ provide: BoardImportSourceHttpClientService, useValue: createMock<BoardImportSourceHttpClientService>() },
				{ provide: FilesStorageClientAdapter, useValue: createMock<FilesStorageClientAdapter>() },
			],
		}).compile();

		service = module.get(BoardImportFileTransferService);
		httpClient = module.get(BoardImportSourceHttpClientService);
		filesStorageClient = module.get(FilesStorageClientAdapter);
	});

	afterAll(async () => {
		await module.close();
	});

	afterEach(() => {
		jest.restoreAllMocks();
		jest.resetAllMocks();
	});

	const setupTransfer = () => {
		const token = 'token';
		const schoolId = new ObjectId().toHexString();
		jest.spyOn(JwtPayloadVo, 'fromJwtToken').mockReturnValue(createMock<JwtPayloadVo>({ schoolId }));
		const session = createMock<BoardImportUserSession>({ signal: new AbortController().signal });
		session.call.mockImplementation((request) => request(token));
		const elementId = new ObjectId().toHexString();
		const file: PlannedFileElement = {
			type: PlannedElementType.FILE,
			url: 'https://files.source.example/attachments/1?signature=secret',
			name: 'photo.jpg',
			mimeType: 'image/jpeg',
		};
		const sourceType = 'test-source';
		const data = Readable.from(['content']);

		return { token, schoolId, session, elementId, file, sourceType, data };
	};

	describe('transfer', () => {
		describe('when the source gives the file and the file storage accepts it', () => {
			const setup = () => {
				const result = setupTransfer();
				httpClient.requestFile.mockResolvedValueOnce(result.data);

				return result;
			};

			it('should load the file from the source of the job', async () => {
				const { session, elementId, file, sourceType } = setup();

				await service.transfer(elementId, file, sourceType, session);

				expect(httpClient.requestFile).toHaveBeenCalledWith({ url: file.url, sourceType, signal: session.signal });
			});

			it('should send the stream of the source as a file of the element in the school of the user', async () => {
				const { token, schoolId, session, elementId, file, sourceType, data } = setup();

				await service.transfer(elementId, file, sourceType, session);

				expect(filesStorageClient.uploadStream).toHaveBeenCalledWith(
					token,
					schoolId,
					StorageLocation.SCHOOL,
					elementId,
					FileRecordParentType.BOARDNODES,
					{ data, name: file.name, mimeType: file.mimeType },
					session.signal
				);
			});

			it('should resolve with true', async () => {
				const { session, elementId, file, sourceType } = setup();

				const result = await service.transfer(elementId, file, sourceType, session);

				expect(result).toBe(true);
			});

			it('should close the stream of the source', async () => {
				const { session, elementId, file, sourceType, data } = setup();

				await service.transfer(elementId, file, sourceType, session);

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
				const { session, elementId, file, sourceType, error } = setup();

				await expect(service.transfer(elementId, file, sourceType, session)).rejects.toBe(error);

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
				const { session, elementId, file, sourceType, data, error } = setup();

				await expect(service.transfer(elementId, file, sourceType, session)).rejects.toBe(error);

				expect(data.destroyed).toBe(true);
			});

			it('should end the stream of the source with an error, so that the form data ends the upload request', async () => {
				const { session, elementId, file, sourceType, data, error } = setup();

				await expect(service.transfer(elementId, file, sourceType, session)).rejects.toBe(error);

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

			it('should resolve with false', async () => {
				const { session, elementId, file, sourceType } = setup();

				const result = await service.transfer(elementId, file, sourceType, session);

				expect(result).toBe(false);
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
					const { session, elementId, file, sourceType, error } = setup();

					await expect(service.transfer(elementId, file, sourceType, session)).rejects.toBe(error);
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

			it('should reject with an error that does not contain the address of the file', async () => {
				const { session, elementId, file, sourceType } = setup();

				const result = service.transfer(elementId, file, sourceType, session);

				await expect(result).rejects.toThrow('File of the source not loaded');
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
				const { session, elementId, file, sourceType, data, secondData } = setup();

				await service.transfer(elementId, file, sourceType, session);

				expect(filesStorageClient.uploadStream.mock.calls.map((call) => call[5].data)).toEqual([data, secondData]);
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
				const { token, schoolId, session, elementId, file, sourceType } = setup();

				await service.transferIfMissing(elementId, file, sourceType, session);

				expect(filesStorageClient.list).toHaveBeenCalledWith(
					token,
					schoolId,
					StorageLocation.SCHOOL,
					elementId,
					FileRecordParentType.BOARDNODES
				);
			});

			it('should resolve with true and transfer and delete nothing', async () => {
				const { session, elementId, file, sourceType } = setup();

				const result = await service.transferIfMissing(elementId, file, sourceType, session);

				expect(result).toBe(true);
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
				const { token, session, elementId, file, sourceType, record } = setup();

				const result = await service.transferIfMissing(elementId, file, sourceType, session);

				expect(result).toBe(true);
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
				const { session, elementId, file, sourceType } = setup();

				const result = await service.transferIfMissing(elementId, file, sourceType, session);

				expect(result).toBe(true);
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
				const { session, elementId, file, sourceType, error } = setup();

				await expect(service.transferIfMissing(elementId, file, sourceType, session)).rejects.toBe(error);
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

			it('should resolve with false', async () => {
				const { session, elementId, file, sourceType } = setup();

				const result = await service.transferIfMissing(elementId, file, sourceType, session);

				expect(result).toBe(false);
			});
		});
	});
});
