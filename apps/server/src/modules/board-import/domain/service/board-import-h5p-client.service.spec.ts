import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { ObjectId } from '@mikro-orm/mongodb';
import { HttpService } from '@nestjs/axios';
import { Test, type TestingModule } from '@nestjs/testing';
import { axiosResponseFactory } from '@testing/factory/axios-response.factory';
import { type AxiosInstance } from 'axios';
import FormDataReadable from 'form-data';
import { PassThrough, Readable } from 'node:stream';
import { text } from 'node:stream/consumers';
import { BOARD_IMPORT_H5P_CONFIG_TOKEN, BoardImportH5pConfig } from '../../board-import.config';
import { type BoardImportH5pPackage, BoardImportH5pClientService } from './board-import-h5p-client.service';

describe(BoardImportH5pClientService.name, () => {
	let module: TestingModule;
	let service: BoardImportH5pClientService;
	let axiosRef: DeepMocked<AxiosInstance>;
	const config = new BoardImportH5pConfig();
	config.serviceBaseUrl = 'http://api-h5p-svc:4448';

	beforeAll(async () => {
		axiosRef = createMock<AxiosInstance>();
		module = await Test.createTestingModule({
			providers: [
				BoardImportH5pClientService,
				{ provide: HttpService, useValue: createMock<HttpService>({ axiosRef }) },
				{ provide: BOARD_IMPORT_H5P_CONFIG_TOKEN, useValue: config },
			],
		}).compile();

		service = module.get(BoardImportH5pClientService);
	});

	afterAll(async () => {
		await module.close();
	});

	afterEach(() => {
		jest.resetAllMocks();
	});

	describe('uploadPackage', () => {
		const setupUpload = () => {
			const jwt = 'token';
			const content = 'content of the file';
			const data = Readable.from([content]);
			const sizeInBytes = content.length;
			const abortController = new AbortController();
			const expectedUrl = 'http://api-h5p-svc:4448/api/v3/h5p-editor/ajax?action=library-upload';
			const params = { cards: [{ text: 'Question' }] };
			const metadata = {
				title: 'Flashcards',
				mainLibrary: 'H5P.Flashcards',
				preloadedDependencies: [
					{ machineName: 'FontAwesome', majorVersion: '4', minorVersion: '5' },
					{ machineName: 'H5P.Flashcards', majorVersion: '1', minorVersion: '7' },
				],
			};

			return { jwt, content, data, sizeInBytes, abortController, expectedUrl, params, metadata };
		};

		describe('when the H5P service accepts the file', () => {
			const setup = () => {
				const result = setupUpload();
				const responseData = { success: true, data: { content: result.params, h5p: result.metadata } };
				axiosRef.post.mockResolvedValueOnce(axiosResponseFactory.build({ data: responseData }));
				const expected: BoardImportH5pPackage = {
					library: 'H5P.Flashcards 1.7',
					params: result.params,
					metadata: result.metadata,
				};

				return { ...result, expected };
			};

			it('should return the content with the name and the version of the main library', async () => {
				const { jwt, data, sizeInBytes, abortController, expected } = setup();

				const result = await service.uploadPackage(jwt, data, sizeInBytes, abortController.signal);

				expect(result).toEqual(expected);
			});

			it('should send a multipart body with the token and without a redirect', async () => {
				const { jwt, data, sizeInBytes, abortController, expectedUrl } = setup();

				await service.uploadPackage(jwt, data, sizeInBytes, abortController.signal);

				expect(axiosRef.post).toHaveBeenCalledWith(
					expectedUrl,
					expect.any(FormDataReadable),
					expect.objectContaining({
						headers: expect.objectContaining({
							'content-type': expect.stringContaining('multipart/form-data; boundary='),
							Authorization: `Bearer ${jwt}`,
						}),
						maxRedirects: 0,
						signal: expect.any(AbortSignal),
					})
				);
			});

			it('should send the stream as the field h5p with a file name that ends with .h5p', async () => {
				const { jwt, content, data, sizeInBytes, abortController } = setup();

				await service.uploadPackage(jwt, data, sizeInBytes, abortController.signal);

				const body = axiosRef.post.mock.calls[0][1];
				const sentBody = body instanceof FormDataReadable ? await text(body.pipe(new PassThrough())) : '';
				expect(sentBody).toContain('name="h5p"; filename="content.h5p"');
				expect(sentBody).toContain(content);
			});

			it('should send a body of known size, so that axios sets a Content-Length', async () => {
				const { jwt, data, sizeInBytes, abortController } = setup();

				await service.uploadPackage(jwt, data, sizeInBytes, abortController.signal);

				const body = axiosRef.post.mock.calls[0][1];
				const knownLength = body instanceof FormDataReadable ? body.getLengthSync() : undefined;
				const sentBody = body instanceof FormDataReadable ? await text(body.pipe(new PassThrough())) : '';
				expect(knownLength).toBe(Buffer.byteLength(sentBody));
			});
		});

		describe('when the stream of the file fails', () => {
			it('should abort the request', async () => {
				const { jwt, data, sizeInBytes, abortController } = setupUpload();
				axiosRef.post.mockImplementationOnce(
					(_url, _body, requestConfig) =>
						new Promise((_resolve, reject) => {
							requestConfig?.signal?.addEventListener?.('abort', () => reject(new Error('canceled')));
						})
				);

				const promise = service.uploadPackage(jwt, data, sizeInBytes, abortController.signal);
				data.destroy(new Error('stream failed'));

				await expect(promise).rejects.toThrow('canceled');
			});
		});

		describe('when the H5P service rejects the file', () => {
			it('should reject with the error of the request', async () => {
				const { jwt, data, sizeInBytes, abortController } = setupUpload();
				const error = new Error('Request failed with status code 500');
				axiosRef.post.mockRejectedValueOnce(error);

				await expect(service.uploadPackage(jwt, data, sizeInBytes, abortController.signal)).rejects.toBe(error);
			});
		});

		describe('when the answer has no usable content', () => {
			it.each([
				{ name: 'no data', build: () => 'text' },
				{
					name: 'no metadata',
					build: (params: unknown) => {
						return { data: { content: params } };
					},
				},
				{
					name: 'no parameters',
					build: (_params: unknown, metadata: unknown) => {
						return { data: { h5p: metadata } };
					},
				},
				{
					name: 'no dependency for the main library',
					build: (params: unknown) => {
						return {
							data: { content: params, h5p: { mainLibrary: 'H5P.Flashcards' } },
						};
					},
				},
				{
					name: 'a main library without version',
					build: (params: unknown) => {
						return {
							data: {
								content: params,
								h5p: { mainLibrary: 'H5P.Flashcards', preloadedDependencies: [{ machineName: 'H5P.Flashcards' }] },
							},
						};
					},
				},
			])('should reject for an answer with $name', async ({ build }) => {
				const { jwt, data, sizeInBytes, abortController, params, metadata } = setupUpload();
				axiosRef.post.mockResolvedValueOnce(axiosResponseFactory.build({ data: build(params, metadata) }));

				await expect(service.uploadPackage(jwt, data, sizeInBytes, abortController.signal)).rejects.toThrow(
					'The H5P service gave no content'
				);
			});
		});
	});

	describe('createContent', () => {
		const setup = (responseData: unknown) => {
			const jwt = 'token';
			const elementId = new ObjectId().toHexString();
			const contentId = new ObjectId().toHexString();
			const abortController = new AbortController();
			const h5pPackage: BoardImportH5pPackage = {
				library: 'H5P.Flashcards 1.7',
				params: { cards: [] },
				metadata: { title: 'Flashcards' },
			};
			const expectedUrl = 'http://api-h5p-svc:4448/api/v3/h5p-editor/edit';
			const expectedBody = {
				library: h5pPackage.library,
				params: { params: h5pPackage.params, metadata: h5pPackage.metadata },
				parentType: 'board-element',
				parentId: elementId,
			};
			axiosRef.post.mockResolvedValueOnce(
				axiosResponseFactory.build({ data: responseData === undefined ? { contentId } : responseData })
			);

			return { jwt, elementId, contentId, abortController, h5pPackage, expectedUrl, expectedBody };
		};

		describe('when the H5P service saves the content', () => {
			it('should return the ID of the content', async () => {
				const { jwt, elementId, contentId, abortController, h5pPackage } = setup(undefined);

				const result = await service.createContent(jwt, elementId, h5pPackage, abortController.signal);

				expect(result).toBe(contentId);
			});

			it('should send the content with the element as its parent', async () => {
				const { jwt, elementId, abortController, h5pPackage, expectedUrl, expectedBody } = setup(undefined);

				await service.createContent(jwt, elementId, h5pPackage, abortController.signal);

				expect(axiosRef.post).toHaveBeenCalledWith(expectedUrl, expectedBody, {
					headers: { Authorization: `Bearer ${jwt}` },
					maxRedirects: 0,
					signal: abortController.signal,
				});
			});
		});

		describe('when the answer has no content ID', () => {
			it.each([{ responseData: 'text' }, { responseData: { contentId: 1 } }])(
				'should reject for the answer $responseData',
				async ({ responseData }) => {
					const { jwt, elementId, abortController, h5pPackage } = setup(responseData);

					const promise = service.createContent(jwt, elementId, h5pPackage, abortController.signal);

					await expect(promise).rejects.toThrow(TypeError);
					await expect(promise).rejects.toThrow('The H5P service gave no content ID');
				}
			);
		});
	});
});
