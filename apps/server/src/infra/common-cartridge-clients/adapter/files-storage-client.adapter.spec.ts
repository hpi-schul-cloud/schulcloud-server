import { faker } from '@faker-js/faker';
import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { AxiosErrorLoggable } from '@infra/error';
import { fileRecordResponseFactory } from '@infra/files-storage-rest-client/testing';
import { Logger } from '@infra/logger';
import { HttpService } from '@nestjs/axios';
import { Test, type TestingModule } from '@nestjs/testing';
import { axiosResponseFactory } from '@testing/factory/axios-response.factory';
import { AxiosError } from 'axios';
import FormDataReadable from 'form-data';
import { PassThrough, Readable } from 'node:stream';
import { text } from 'node:stream/consumers';
import util from 'node:util';
import { from, throwError } from 'rxjs';
import { FILE_STORAGE_CLIENT_CONFIG_TOKEN, type FileStorageClientConfig } from '../common-cartridge-clients.configs';
import { FileApi, FileRecordParentType, type FileRecordResponse, StorageLocation } from '../fs-generated';
import { GenericFileStorageLoggable } from '../loggables';
import { AdapterUtils } from './adapter.utils';
import { FilesStorageClientAdapter } from './files-storage-client.adapter';

describe(FilesStorageClientAdapter.name, () => {
	let module: TestingModule;
	let filesStorageClientAdapter: FilesStorageClientAdapter;
	let httpServiceMock: DeepMocked<HttpService>;
	let config: FileStorageClientConfig;
	let loggerMock: DeepMocked<Logger>;
	let fileApiMock: DeepMocked<FileApi>;

	beforeAll(async () => {
		module = await Test.createTestingModule({
			providers: [
				{
					provide: Logger,
					useValue: createMock<Logger>(),
				},
				{
					provide: HttpService,
					useValue: createMock<HttpService>(),
				},
				{
					provide: FILE_STORAGE_CLIENT_CONFIG_TOKEN,
					useValue: {
						basePath: faker.internet.url(),
					},
				},
				{
					provide: FileApi,
					useValue: createMock<FileApi>(),
				},
			],
		}).compile();

		loggerMock = module.get(Logger);
		httpServiceMock = module.get(HttpService);
		httpServiceMock = module.get(HttpService);
		config = module.get(FILE_STORAGE_CLIENT_CONFIG_TOKEN);
		fileApiMock = module.get(FileApi);

		filesStorageClientAdapter = new FilesStorageClientAdapter(loggerMock, httpServiceMock, config, fileApiMock);
	});

	afterAll(async () => {
		await module.close();
	});

	beforeEach(() => {
		jest.clearAllMocks();
	});

	it('should be defined', () => {
		expect(filesStorageClientAdapter).toBeDefined();
	});

	describe('list', () => {
		describe('when listing file records', () => {
			const setup = () => {
				const jwt = faker.internet.jwt();
				const storageLocationId = faker.string.uuid();
				const storageLocation = StorageLocation.SCHOOL;
				const parentId = faker.string.uuid();
				const parentType = FileRecordParentType.USERS;

				const fileRecords = fileRecordResponseFactory.buildList(3);
				fileApiMock.list.mockResolvedValueOnce(axiosResponseFactory.build({ data: { data: fileRecords } }));

				return { jwt, storageLocationId, storageLocation, parentId, parentType, fileRecords };
			};

			it('should delegate to fileApi', async () => {
				const { jwt, storageLocationId, storageLocation, parentId, parentType, fileRecords } = setup();

				const result = await filesStorageClientAdapter.list(
					jwt,
					storageLocationId,
					storageLocation,
					parentId,
					parentType
				);

				expect(fileApiMock.list).toHaveBeenCalledWith(
					storageLocationId,
					storageLocation,
					parentId,
					parentType,
					undefined,
					undefined,
					AdapterUtils.createAxiosConfigForJwt(jwt)
				);
				expect(result).toStrictEqual(fileRecords);
			});
		});
	});

	describe('getFileRecord', () => {
		describe('when fetching file records', () => {
			const setup = () => {
				const jwt = faker.internet.jwt();
				const fileRecordId = faker.string.uuid();
				const fileRecord = fileRecordResponseFactory.build();

				fileApiMock.getFileRecord.mockResolvedValueOnce(axiosResponseFactory.build({ data: fileRecord }));

				return { jwt, fileRecordId, fileRecord };
			};

			it('should delegate to fileApi', async () => {
				const { jwt, fileRecordId, fileRecord } = setup();

				const result = await filesStorageClientAdapter.getFileRecord(jwt, fileRecordId);

				expect(fileApiMock.getFileRecord).toHaveBeenCalledWith(fileRecordId, AdapterUtils.createAxiosConfigForJwt(jwt));
				expect(result).toStrictEqual(fileRecord);
			});
		});
	});

	describe('getStream', () => {
		describe('when download succeeds', () => {
			const setup = () => {
				const fileRecordId = faker.string.uuid();
				const fileName = faker.system.fileName();
				const observable = from([axiosResponseFactory.build({ data: Readable.from('') })]);
				const jwt = faker.internet.jwt();

				httpServiceMock.get.mockReturnValue(observable);

				return {
					fileRecordId,
					fileName,
					jwt,
				};
			};

			it('should return the response stream', async () => {
				const { fileRecordId, fileName, jwt } = setup();

				const result = await filesStorageClientAdapter.getStream(jwt, fileRecordId, fileName);

				expect(result).toBeDefined();
				expect(httpServiceMock.get).toHaveBeenCalledWith(expect.any(String), {
					responseType: 'stream',
					headers: {
						Authorization: expect.any(String),
					},
				});
			});
		});

		describe('when download fails with AxiosError', () => {
			const setup = () => {
				const fileRecordId = faker.string.uuid();
				const fileName = faker.system.fileName();
				const jwt = faker.internet.jwt();
				const observable = throwError(() => new AxiosError());

				httpServiceMock.get.mockReturnValue(observable);

				return {
					fileRecordId,
					fileName,
					jwt,
				};
			};

			it('should return null and log AxiosErrorLoggable', async () => {
				const { fileRecordId, fileName, jwt } = setup();

				const result = await filesStorageClientAdapter.getStream(jwt, fileRecordId, fileName);

				expect(result).toBeNull();
				expect(loggerMock.error).toHaveBeenCalledWith(
					new AxiosErrorLoggable(expect.any(AxiosError) as unknown as AxiosError, 'FilesStorageClientAdapter.getStream')
				);
			});
		});

		describe('when download fails with unknown Error', () => {
			const setup = () => {
				const fileRecordId = faker.string.uuid();
				const fileName = faker.system.fileName();
				const error = new Error('error');
				const jwt = faker.internet.jwt();
				const observable = throwError(() => error);

				httpServiceMock.get.mockReturnValue(observable);

				return {
					fileRecordId,
					fileName,
					error,
					jwt,
				};
			};

			it('should return null and log GenericFileStorageLoggable', async () => {
				const { fileRecordId, fileName, error, jwt } = setup();

				const result = await filesStorageClientAdapter.getStream(jwt, fileRecordId, fileName);

				expect(result).toBeNull();
				expect(loggerMock.error).toHaveBeenCalledWith(
					new GenericFileStorageLoggable(`An unknown error occurred in FilesStorageClientAdapter.getStream`, {
						error: util.inspect(error),
					})
				);
			});
		});

		describe('when download does not return a stream', () => {
			const setup = () => {
				const fileRecordId = faker.string.uuid();
				const fileName = faker.system.fileName();
				const observable = from([axiosResponseFactory.build({ data: Buffer.from('') })]);
				const jwt = faker.internet.jwt();

				httpServiceMock.get.mockReturnValue(observable);

				return {
					fileRecordId,
					fileName,
					jwt,
				};
			};

			it('should return null', async () => {
				const { fileRecordId, fileName, jwt } = setup();

				const result = await filesStorageClientAdapter.getStream(jwt, fileRecordId, fileName);

				expect(result).toBeNull();
				expect(loggerMock.error).not.toHaveBeenCalled();
			});
		});
	});

	describe('upload', () => {
		describe('when upload succeeds', () => {
			const setup = () => {
				const storageLocationId = faker.string.uuid();
				const storageLocation = StorageLocation.SCHOOL;
				const parentId = faker.string.uuid();
				const parentType = FileRecordParentType.BOARDNODES;
				const file = new File([], faker.system.fileName());
				const jwt = faker.internet.jwt();

				httpServiceMock.post.mockReturnValue(from([axiosResponseFactory.build({ data: { id: faker.string.uuid() } })]));

				return {
					storageLocationId,
					storageLocation,
					parentId,
					parentType,
					file,
					jwt,
				};
			};

			it('should return the response data', async () => {
				const { storageLocationId, storageLocation, parentId, parentType, file, jwt } = setup();

				const result = await filesStorageClientAdapter.upload(
					jwt,
					storageLocationId,
					storageLocation,
					parentId,
					parentType,
					file
				);

				expect(result).toEqual({ id: expect.any(String) });
			});
		});

		describe('when upload fails with AxiosError', () => {
			const setup = () => {
				const storageLocationId = faker.string.uuid();
				const storageLocation = StorageLocation.SCHOOL;
				const parentId = faker.string.uuid();
				const parentType = FileRecordParentType.BOARDNODES;
				const file = new File([], faker.system.fileName());
				const jwt = faker.internet.jwt();
				const observable = throwError(() => new AxiosError());

				httpServiceMock.post.mockReturnValue(observable);

				return {
					storageLocationId,
					storageLocation,
					parentId,
					parentType,
					file,
					jwt,
				};
			};

			it('should return null and log AxiosErrorLoggable', async () => {
				const { storageLocationId, storageLocation, parentId, parentType, file, jwt } = setup();

				const result = await filesStorageClientAdapter.upload(
					jwt,
					storageLocationId,
					storageLocation,
					parentId,
					parentType,
					file
				);

				expect(result).toBeNull();
				expect(loggerMock.error).toHaveBeenCalledWith(
					new AxiosErrorLoggable(expect.any(AxiosError) as unknown as AxiosError, 'FilesStorageClientAdapter.upload')
				);
			});
		});

		describe('when upload fails with unknown Error', () => {
			const setup = () => {
				const storageLocationId = faker.string.uuid();
				const storageLocation = StorageLocation.SCHOOL;
				const parentId = faker.string.uuid();
				const parentType = FileRecordParentType.BOARDNODES;
				const file = new File([], faker.system.fileName());
				const error = new Error('error');
				const observable = throwError(() => error);
				const jwt = faker.internet.jwt();

				httpServiceMock.post.mockReturnValue(observable);

				return {
					storageLocationId,
					storageLocation,
					parentId,
					parentType,
					file,
					error,
					jwt,
				};
			};

			it('should return null and log GenericFileStorageLoggable', async () => {
				const { storageLocationId, storageLocation, parentId, parentType, file, error, jwt } = setup();

				const result = await filesStorageClientAdapter.upload(
					jwt,
					storageLocationId,
					storageLocation,
					parentId,
					parentType,
					file
				);

				expect(result).toBeNull();
				expect(loggerMock.error).toHaveBeenCalledWith(
					new GenericFileStorageLoggable(`An unknown error occurred in FilesStorageClientAdapter.upload`, {
						error: util.inspect(error),
					})
				);
			});
		});
	});

	describe('uploadTempFile', () => {
		describe('when upload succeeds', () => {
			const setup = () => {
				const storageLocationId = faker.string.uuid();
				const storageLocation = StorageLocation.SCHOOL;
				const parentId = faker.string.uuid();
				const parentType = FileRecordParentType.BOARDNODES;
				const readable = Readable.from('');
				const fileName = faker.system.fileName();
				const jwt = faker.internet.jwt();
				const returnedId = faker.string.uuid();

				httpServiceMock.post.mockReturnValue(from([axiosResponseFactory.build({ data: { id: returnedId } })]));

				return {
					storageLocationId,
					storageLocation,
					parentId,
					parentType,
					readable,
					fileName,
					jwt,
					returnedId,
				};
			};

			it('should return the response data', async () => {
				const { storageLocationId, storageLocation, parentId, parentType, readable, fileName, jwt, returnedId } =
					setup();

				const result = await filesStorageClientAdapter.uploadTempFile(
					jwt,
					storageLocationId,
					storageLocation,
					parentId,
					parentType,
					readable,
					fileName
				);

				expect(result).toEqual({ id: returnedId });
			});
		});

		describe('when upload fails with AxiosError', () => {
			const setup = () => {
				const storageLocationId = faker.string.uuid();
				const storageLocation = StorageLocation.SCHOOL;
				const parentId = faker.string.uuid();
				const parentType = FileRecordParentType.BOARDNODES;
				const readable = Readable.from('');
				const fileName = faker.system.fileName();
				const jwt = faker.internet.jwt();
				const observable = throwError(() => new AxiosError());

				httpServiceMock.post.mockReturnValue(observable);

				return {
					storageLocationId,
					storageLocation,
					parentId,
					parentType,
					readable,
					fileName,
					jwt,
				};
			};

			it('should return null and log AxiosErrorLoggable', async () => {
				const { storageLocationId, storageLocation, parentId, parentType, readable, fileName, jwt } = setup();

				const result = await filesStorageClientAdapter.uploadTempFile(
					jwt,
					storageLocationId,
					storageLocation,
					parentId,
					parentType,
					readable,
					fileName
				);

				expect(result).toBeNull();
				expect(loggerMock.error).toHaveBeenCalledWith(
					new AxiosErrorLoggable(
						expect.any(AxiosError) as unknown as AxiosError,
						'FilesStorageClientAdapter.uploadTempFile'
					)
				);
			});
		});

		describe('when upload fails with unknown Error', () => {
			const setup = () => {
				const storageLocationId = faker.string.uuid();
				const storageLocation = StorageLocation.SCHOOL;
				const parentId = faker.string.uuid();
				const parentType = FileRecordParentType.BOARDNODES;
				const readable = Readable.from('');
				const fileName = faker.system.fileName();
				const jwt = faker.internet.jwt();
				const error = new Error('error');
				const observable = throwError(() => error);

				httpServiceMock.post.mockReturnValue(observable);

				return {
					storageLocationId,
					storageLocation,
					parentId,
					parentType,
					readable,
					fileName,
					error,
					jwt,
				};
			};

			it('should return null and log GenericFileStorageLoggable', async () => {
				const { storageLocationId, storageLocation, parentId, parentType, readable, fileName, error, jwt } = setup();

				const result = await filesStorageClientAdapter.uploadTempFile(
					jwt,
					storageLocationId,
					storageLocation,
					parentId,
					parentType,
					readable,
					fileName
				);

				expect(result).toBeNull();
				expect(loggerMock.error).toHaveBeenCalledWith(
					new GenericFileStorageLoggable(`An unknown error occurred in FilesStorageClientAdapter.uploadTempFile`, {
						error: util.inspect(error),
					})
				);
			});
		});
	});

	describe('uploadStream', () => {
		const setupUpload = (fileProps: { name?: string; mimeType?: string } = {}) => {
			const storageLocationId = faker.string.uuid();
			const storageLocation = StorageLocation.SCHOOL;
			const parentId = faker.string.uuid();
			const parentType = FileRecordParentType.BOARDNODES;
			const content = faker.string.alphanumeric(20);
			const file = { data: Readable.from([content]), name: 'Übung 1.pdf', mimeType: 'application/pdf', ...fileProps };
			const jwt = faker.internet.jwt();
			const abortController = new AbortController();
			const { signal } = abortController;
			const expectedUrl = new URL(
				`/api/v3/file/upload/${storageLocation}/${storageLocationId}/${parentType}/${parentId}`,
				config.basePath
			).toString();

			const upload = (): Promise<FileRecordResponse> =>
				filesStorageClientAdapter.uploadStream(
					jwt,
					storageLocationId,
					storageLocation,
					parentId,
					parentType,
					file,
					signal
				);

			return { file, content, jwt, abortController, expectedUrl, upload };
		};

		const getSentSignal = (): AbortSignal | undefined => {
			const [, , requestConfig] = httpServiceMock.post.mock.calls[0];

			return requestConfig?.signal instanceof AbortSignal ? requestConfig.signal : undefined;
		};

		const readSentBody = async (): Promise<string> => {
			const body = httpServiceMock.post.mock.calls[0][1];
			const sentBody = body instanceof FormDataReadable ? await text(body.pipe(new PassThrough())) : '';

			return sentBody;
		};

		describe('when the upload succeeds', () => {
			const setup = () => {
				const result = setupUpload();
				const fileRecord = fileRecordResponseFactory.build();
				httpServiceMock.post.mockReturnValueOnce(from([axiosResponseFactory.build({ data: fileRecord })]));

				return { ...result, fileRecord };
			};

			it('should return the file record', async () => {
				const { upload, fileRecord } = setup();

				const result = await upload();

				expect(result).toEqual(fileRecord);
			});

			it('should send the stream as a multipart body to the regular upload, with the token and the signal', async () => {
				const { jwt, expectedUrl, upload } = setup();

				await upload();

				expect(httpServiceMock.post).toHaveBeenCalledWith(expectedUrl, expect.any(FormDataReadable), {
					headers: expect.objectContaining({
						'content-type': expect.stringContaining('multipart/form-data; boundary='),
						Authorization: `Bearer ${jwt}`,
					}),
					maxRedirects: 0,
					signal: expect.any(AbortSignal),
				});
			});

			it('should send the content with the name and the type of the file', async () => {
				const { file, content, upload } = setup();

				await upload();

				const sentBody = await readSentBody();
				expect(sentBody).toContain(`filename="${file.name}"`);
				expect(sentBody).toContain(`Content-Type: ${file.mimeType}`);
				expect(sentBody).toContain(content);
			});
		});

		describe('when the file has no name', () => {
			const setup = () => {
				const result = setupUpload({ name: '' });
				const expectedName = 'file';
				httpServiceMock.post.mockReturnValueOnce(from([axiosResponseFactory.build()]));

				return { ...result, expectedName };
			};

			it('should send the file with a fallback name', async () => {
				const { expectedName, upload } = setup();

				await upload();

				const sentBody = await readSentBody();
				expect(sentBody).toContain(`filename="${expectedName}"`);
			});
		});

		describe('when the name of the file contains a slash or a backslash', () => {
			const setup = () => {
				const result = setupUpload({ name: 'Klasse 5/6\\Übung.pdf' });
				const expectedName = 'Klasse 5_6_Übung.pdf';
				httpServiceMock.post.mockReturnValueOnce(from([axiosResponseFactory.build()]));

				return { ...result, expectedName };
			};

			it('should replace them, so that the file storage keeps the full name', async () => {
				const { expectedName, upload } = setup();

				await upload();

				const sentBody = await readSentBody();
				expect(sentBody).toContain(`filename="${expectedName}"`);
			});
		});

		describe('when the type of the file contains a line break', () => {
			const setup = () => {
				const injectedHeader = 'X-Injected: true';
				const result = setupUpload({ mimeType: `image/png\r\n${injectedHeader}` });
				httpServiceMock.post.mockReturnValueOnce(from([axiosResponseFactory.build()]));

				return { ...result, injectedHeader };
			};

			it('should not send the type', async () => {
				const { injectedHeader, upload } = setup();

				await upload();

				const sentBody = await readSentBody();
				expect(sentBody).not.toContain(injectedHeader);
			});
		});

		describe('when the signal of the caller aborts', () => {
			const setup = () => {
				const result = setupUpload();
				httpServiceMock.post.mockReturnValueOnce(from([axiosResponseFactory.build()]));

				return result;
			};

			it('should abort the request', async () => {
				const { abortController, upload } = setup();

				await upload();
				const isAbortedBefore = getSentSignal()?.aborted;
				abortController.abort();

				expect(isAbortedBefore).toBe(false);
				expect(getSentSignal()?.aborted).toBe(true);
			});
		});

		describe('when the stream of the file fails', () => {
			const setup = () => {
				const result = setupUpload();
				const error = new Error('stream failed');
				httpServiceMock.post.mockReturnValueOnce(from([axiosResponseFactory.build()]));

				return { ...result, error };
			};

			it('should abort the request', async () => {
				const { file, error, upload } = setup();

				await upload();
				file.data.destroy(error);
				await new Promise((resolve) => {
					setImmediate(resolve);
				});

				expect(getSentSignal()?.aborted).toBe(true);
			});
		});

		describe('when the upload fails', () => {
			const setup = () => {
				const result = setupUpload();
				const error = new Error('upload failed');
				httpServiceMock.post.mockReturnValueOnce(throwError(() => error));

				return { ...result, error };
			};

			it('should reject with the error and not log it', async () => {
				const { error, upload } = setup();

				await expect(upload()).rejects.toBe(error);

				expect(loggerMock.error).not.toHaveBeenCalled();
			});
		});
	});

	describe('uploadFromUrl', () => {
		describe('when the file storage loads the file', () => {
			const setup = () => {
				const jwt = faker.internet.jwt();
				const storageLocationId = faker.string.uuid();
				const storageLocation = StorageLocation.SCHOOL;
				const parentId = faker.string.uuid();
				const parentType = FileRecordParentType.BOARDNODES;
				const fileUrlParams = { url: faker.internet.url(), fileName: faker.system.fileName() };
				const timeoutMs = faker.number.int({ min: 1000, max: 30000 });

				const fileRecord = fileRecordResponseFactory.build();
				fileApiMock.uploadFromUrl.mockResolvedValueOnce(axiosResponseFactory.build({ data: fileRecord }));

				return { jwt, storageLocationId, storageLocation, parentId, parentType, fileUrlParams, timeoutMs, fileRecord };
			};

			it('should delegate to FileApi', async () => {
				const { jwt, storageLocationId, storageLocation, parentId, parentType, fileUrlParams, timeoutMs, fileRecord } =
					setup();

				const result = await filesStorageClientAdapter.uploadFromUrl(
					jwt,
					storageLocationId,
					storageLocation,
					parentId,
					parentType,
					fileUrlParams,
					timeoutMs
				);

				expect(fileApiMock.uploadFromUrl).toHaveBeenCalledWith(
					storageLocationId,
					storageLocation,
					parentId,
					parentType,
					fileUrlParams,
					{ ...AdapterUtils.createAxiosConfigForJwt(jwt), timeout: timeoutMs }
				);
				expect(result).toStrictEqual(fileRecord);
			});
		});
	});

	describe('deleteFile', () => {
		describe('when deleting a file', () => {
			const setup = () => {
				const fileRecordId = faker.string.uuid();
				const jwt = faker.internet.jwt();

				return {
					fileRecordId,
					jwt,
				};
			};

			it('should delegate to FileApi', async () => {
				const { fileRecordId, jwt } = setup();

				await expect(filesStorageClientAdapter.deleteFile(jwt, fileRecordId)).resolves.not.toThrow();
				expect(fileApiMock.deleteFile).toHaveBeenCalledWith(fileRecordId, AdapterUtils.createAxiosConfigForJwt(jwt));
			});
		});
	});
});
