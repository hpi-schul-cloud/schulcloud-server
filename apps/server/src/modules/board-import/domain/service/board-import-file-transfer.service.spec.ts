import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { JwtPayloadVo } from '@infra/auth-guard';
import { FileRecordParentType, FilesStorageClientAdapter, StorageLocation } from '@infra/common-cartridge-clients';
import { ObjectId } from '@mikro-orm/mongodb';
import { Test, type TestingModule } from '@nestjs/testing';
import { Readable } from 'node:stream';
import { type BoardImportFileTransfer, BoardImportFileTransferService } from './board-import-file-transfer.service';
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

	const setupTransfer = (props: Partial<BoardImportFileTransfer> = {}) => {
		const token = 'token';
		const schoolId = new ObjectId().toHexString();
		jest.spyOn(JwtPayloadVo, 'fromJwtToken').mockReturnValue(createMock<JwtPayloadVo>({ schoolId }));
		const jobSignal = new AbortController();
		const session = createMock<BoardImportUserSession>({ signal: jobSignal.signal });
		session.call.mockImplementation((request) => request(token));
		const transfer: BoardImportFileTransfer = {
			elementId: new ObjectId().toHexString(),
			url: 'https://files.source.example/attachments/1',
			name: 'photo.jpg',
			mimeType: 'image/jpeg',
			sourceType: 'test-source',
			...props,
		};
		const data = Readable.from(['content']);
		httpClient.requestFile.mockResolvedValueOnce(data);

		return { token, schoolId, session, jobSignal, transfer, data };
	};

	describe('transfer', () => {
		describe('when the source gives the file and the file storage accepts it', () => {
			const setup = () => {
				const result = setupTransfer();

				return result;
			};

			it('should load the file from the source of the job', async () => {
				const { session, transfer } = setup();

				await service.transfer(transfer, session);

				expect(httpClient.requestFile).toHaveBeenCalledWith({
					url: transfer.url,
					sourceType: transfer.sourceType,
					signal: session.signal,
				});
			});

			it('should send the stream of the source as a file of the element in the school of the user', async () => {
				const { token, schoolId, session, transfer, data } = setup();

				await service.transfer(transfer, session);

				expect(filesStorageClient.uploadStream).toHaveBeenCalledWith(
					token,
					schoolId,
					StorageLocation.SCHOOL,
					transfer.elementId,
					FileRecordParentType.BOARDNODES,
					{ data, name: transfer.name, mimeType: transfer.mimeType },
					expect.any(AbortSignal)
				);
			});

			it('should close the stream of the source', async () => {
				const { session, transfer, data } = setup();

				await service.transfer(transfer, session);

				expect(data.destroyed).toBe(true);
			});
		});

		describe('when the file has no name', () => {
			it('should send the file with a fallback name', async () => {
				const { session, transfer } = setupTransfer({ name: '' });

				await service.transfer(transfer, session);

				expect(filesStorageClient.uploadStream.mock.calls[0][5].name).toEqual('file');
			});
		});

		describe('when the source rejects the request', () => {
			const setup = () => {
				const result = setupTransfer();
				const error = new Error('rejected');
				httpClient.requestFile.mockReset();
				httpClient.requestFile.mockRejectedValueOnce(error);

				return { ...result, error };
			};

			it('should pass the error and send nothing to the file storage', async () => {
				const { session, transfer, error } = setup();

				await expect(service.transfer(transfer, session)).rejects.toBe(error);

				expect(filesStorageClient.uploadStream).not.toHaveBeenCalled();
			});
		});

		describe('when the file storage rejects the upload', () => {
			const setup = () => {
				const result = setupTransfer();
				const error = new Error('upload failed');
				filesStorageClient.uploadStream.mockRejectedValueOnce(error);

				return { ...result, error };
			};

			it('should pass the error and close the stream of the source', async () => {
				const { session, transfer, data, error } = setup();

				await expect(service.transfer(transfer, session)).rejects.toBe(error);

				expect(data.destroyed).toBe(true);
			});
		});

		describe('when the stream of the source fails during the upload', () => {
			const setup = () => {
				const result = setupTransfer();
				const secretUrl = 'https://files.source.example/attachments/1?signature=secret';
				// The upload waits for the end of the stream, as the HTTP client does.
				filesStorageClient.uploadStream.mockImplementationOnce(
					(_token, _schoolId, _location, _parentId, _parentType, _file, signal) =>
						new Promise((_resolve, reject) => {
							signal?.addEventListener('abort', () => reject(new Error('canceled')));
							result.data.destroy(new Error(`request to ${secretUrl} failed`));
						})
				);

				return { ...result, secretUrl };
			};

			it('should stop the upload and reject with an error that does not contain the address', async () => {
				const { session, transfer, secretUrl } = setup();

				const result = service.transfer(transfer, session);

				await expect(result).rejects.toThrow('File of the source not loaded');
				await expect(result).rejects.not.toThrow(secretUrl);
			});
		});

		describe('when the session sends the request a second time', () => {
			const setup = () => {
				const result = setupTransfer();
				const secondData = Readable.from(['content']);
				httpClient.requestFile.mockResolvedValueOnce(secondData);
				result.session.call.mockImplementation(async (request) => {
					await request('first-token').catch(() => undefined);
					const response = await request('second-token');

					return response;
				});
				filesStorageClient.uploadStream.mockRejectedValueOnce(new Error('unauthorized'));

				return { ...result, secondData };
			};

			it('should load the file from the source again for the second upload', async () => {
				const { session, transfer, data, secondData } = setup();

				await service.transfer(transfer, session);

				expect(filesStorageClient.uploadStream.mock.calls.map((call) => call[5].data)).toEqual([data, secondData]);
			});
		});

		describe('when the signal of the job aborts during the upload', () => {
			const setup = () => {
				const result = setupTransfer();
				const error = new Error('canceled');
				filesStorageClient.uploadStream.mockImplementationOnce(
					(_token, _schoolId, _location, _parentId, _parentType, _file, signal) =>
						new Promise((_resolve, reject) => {
							signal?.addEventListener('abort', () => reject(error));
							result.jobSignal.abort();
						})
				);

				return { ...result, error };
			};

			it('should stop the upload and pass its error', async () => {
				const { session, transfer, error } = setup();

				await expect(service.transfer(transfer, session)).rejects.toBe(error);
			});
		});
	});
});
