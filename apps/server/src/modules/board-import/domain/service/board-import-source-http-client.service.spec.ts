import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { HttpService } from '@nestjs/axios';
import { Test, type TestingModule } from '@nestjs/testing';
import { axiosResponseFactory } from '@testing/factory/axios-response.factory';
import { AxiosError, AxiosHeaders, type AxiosInstance, type AxiosRequestConfig } from 'axios';
import { createServer, type Server } from 'node:http';
import { Readable } from 'node:stream';
import { gzipSync } from 'node:zlib';
import { text } from 'node:stream/consumers';
import { RequestFilteringHttpsAgent } from 'request-filtering-agent';
import { BOARD_IMPORT_SOURCE_REQUEST_CONFIG_TOKEN, BoardImportSourceRequestConfig } from '../../board-import.config';
import {
	BoardImportJobRejectedError,
	BoardImportSourceFileTooLargeError,
	BoardImportSourceTemporaryError,
} from '../error';
import { BoardImportJobLogReason } from '../type';
import {
	type BoardImportSourceFilePageRequest,
	type BoardImportSourceFileRequest,
	type BoardImportSourceRequest,
	BoardImportSourceHttpClientService,
} from './board-import-source-http-client.service';
import { BoardImportSourceService } from './board-import-source.service';

// Each test uses its own host, so that the wait times of one test do not delay another test.
const getExactHostEntry = (url: string): string => new URL(url).host;

describe(BoardImportSourceHttpClientService.name, () => {
	let module: TestingModule;
	let service: BoardImportSourceHttpClientService;
	let axiosInstance: DeepMocked<AxiosInstance>;
	let sourceService: DeepMocked<BoardImportSourceService>;
	let config: BoardImportSourceRequestConfig;

	beforeAll(async () => {
		axiosInstance = createMock<AxiosInstance>();
		module = await Test.createTestingModule({
			providers: [
				BoardImportSourceHttpClientService,
				{ provide: HttpService, useValue: createMock<HttpService>({ axiosRef: axiosInstance }) },
				{ provide: BoardImportSourceService, useValue: createMock<BoardImportSourceService>() },
				{ provide: BOARD_IMPORT_SOURCE_REQUEST_CONFIG_TOKEN, useValue: new BoardImportSourceRequestConfig() },
			],
		}).compile();

		service = module.get(BoardImportSourceHttpClientService);
		sourceService = module.get(BoardImportSourceService);
		config = module.get(BOARD_IMPORT_SOURCE_REQUEST_CONFIG_TOKEN);
	});

	afterAll(async () => {
		await module.close();
	});

	beforeEach(() => {
		Object.assign(config, new BoardImportSourceRequestConfig(), { minIntervalInMilliseconds: 0, maxRetries: 0 });
	});

	afterEach(() => {
		jest.resetAllMocks();
		jest.useRealTimers();
	});

	const setupRequest = (props: Partial<BoardImportSourceRequest> = {}) => {
		const request: BoardImportSourceRequest = {
			method: 'POST',
			url: 'https://www.source.example/graphql',
			headers: { 'x-token': 'visitor' },
			body: '{"query":"q"}',
			sourceType: 'test-source',
			signal: new AbortController().signal,
			...props,
		};

		return { request };
	};

	const mockLinkChecks = (...results: boolean[]): void => {
		results.forEach((result) =>
			sourceService.findHostEntry.mockImplementationOnce((url) => (result ? getExactHostEntry(url) : undefined))
		);
	};

	const mockResponse = (status: number, data = '', location?: string): void => {
		const headers = location === undefined ? {} : { location };
		axiosInstance.request.mockResolvedValueOnce(axiosResponseFactory.build({ status, data, headers }));
	};

	const mockResponseWithRetryAfter = (status: number, retryAfter: string): void => {
		const headers = { 'retry-after': retryAfter };
		axiosInstance.request.mockResolvedValueOnce(axiosResponseFactory.build({ status, data: 'error', headers }));
	};

	const getSentConfig = (call: number): AxiosRequestConfig => {
		const [sentConfig] = axiosInstance.request.mock.calls[call];

		return sentConfig;
	};

	const expectRejected = async (request: BoardImportSourceRequest, reason: BoardImportJobLogReason): Promise<void> => {
		const error = await service.request(request).catch((e: unknown) => e);

		expect(error).toBeInstanceOf(BoardImportJobRejectedError);
		expect(error).toHaveProperty('reason', reason);
	};

	describe('request', () => {
		describe('when the source answers with status 200', () => {
			const setup = () => {
				const { request } = setupRequest();
				const status = 200;
				const body = '{"data":{}}';
				mockLinkChecks(true);
				mockResponse(status, body);

				return { request, status, body };
			};

			it('should return the status and the body', async () => {
				const { request, status, body } = setup();

				const result = await service.request(request);

				expect(result).toEqual({ status, body, url: request.url });
			});

			it('should check the URL for the source of the request', async () => {
				const { request } = setup();

				await service.request(request);

				expect(sourceService.findHostEntry).toHaveBeenCalledWith(request.url, request.sourceType, 'boardHosts');
			});

			it('should send the request with the limits and without automatic redirects or a proxy', async () => {
				const { request } = setup();

				await service.request(request);

				expect(getSentConfig(0)).toEqual(
					expect.objectContaining({
						method: request.method,
						url: request.url,
						headers: request.headers,
						data: request.body,
						maxRedirects: 0,
						proxy: false,
						responseType: 'text',
						timeout: config.requestTimeoutInSeconds * 1000,
						maxContentLength: config.maxResponseSizeInBytes,
						signal: expect.any(AbortSignal),
					})
				);
			});

			it('should use the agent that rejects addresses that are not public', async () => {
				const { request } = setup();

				await service.request(request);

				expect(getSentConfig(0).httpsAgent).toBeInstanceOf(RequestFilteringHttpsAgent);
			});

			it('should accept each status', async () => {
				const { request } = setup();

				await service.request(request);

				const { validateStatus } = getSentConfig(0);
				expect(validateStatus?.(500)).toBe(true);
			});
		});

		describe('when the source answers with a status for a temporary error', () => {
			const setup = (status: number) => {
				const { request } = setupRequest();
				mockLinkChecks(true);
				mockResponse(status, 'error');

				return { request };
			};

			it.each([408, 429, 500, 503])('should throw an error that permits a new attempt for %s', async (status) => {
				const { request } = setup(status);

				const error = await service.request(request).catch((e: unknown) => e);

				expect(error).toBeInstanceOf(BoardImportSourceTemporaryError);
				expect(error).toMatchObject({ detail: 'temporary status after all retries', status });
			});
		});

		describe('when the source answers with another error status', () => {
			const setup = (status: number) => {
				const { request } = setupRequest();
				const body = 'error';
				mockLinkChecks(true);
				mockResponse(status, body);

				return { request, body };
			};

			it.each([409, 404, 403])('should return the status %s and not throw', async (status: number) => {
				const { request, body } = setup(status);

				const result = await service.request(request);

				expect(result).toEqual({ status, body, url: request.url });
			});
		});

		describe('when the source redirects with status 302 to the same host', () => {
			const setup = () => {
				const { request } = setupRequest();
				const location = 'https://www.source.example/other';
				const finalResponse = { status: 200, body: 'final', url: location };
				mockLinkChecks(true, true);
				mockResponse(302, '', location);
				mockResponse(finalResponse.status, finalResponse.body);

				return { request, location, finalResponse };
			};

			it('should return the answer of the redirect target', async () => {
				const { request, finalResponse } = setup();

				const result = await service.request(request);

				expect(result).toEqual(finalResponse);
			});

			it('should check the redirect target', async () => {
				const { request, location } = setup();

				await service.request(request);

				expect(sourceService.findHostEntry).toHaveBeenCalledTimes(2);
				expect(sourceService.findHostEntry).toHaveBeenLastCalledWith(location, request.sourceType, 'boardHosts');
			});

			it('should send a GET request without body and with the headers', async () => {
				const { request, location } = setup();

				await service.request(request);

				expect(getSentConfig(1)).toEqual(
					expect.objectContaining({
						method: 'GET',
						url: location,
						headers: request.headers,
						data: undefined,
					})
				);
			});
		});

		describe('when the source redirects with status 307', () => {
			const setup = () => {
				const { request } = setupRequest();
				mockLinkChecks(true, true);
				mockResponse(307, '', 'https://www.source.example/other');
				mockResponse(200, 'final');

				return { request };
			};

			it('should keep the method and the body', async () => {
				const { request } = setup();

				await service.request(request);

				expect(getSentConfig(1)).toEqual(expect.objectContaining({ method: request.method, data: request.body }));
			});
		});

		describe('when the redirect target is a relative path', () => {
			const setup = () => {
				const { request } = setupRequest();
				const resolvedUrl = 'https://www.source.example/other';
				mockLinkChecks(true, true);
				mockResponse(308, '', '/other');
				mockResponse(200, 'final');

				return { request, resolvedUrl };
			};

			it('should resolve it against the URL of the request', async () => {
				const { request, resolvedUrl } = setup();

				await service.request(request);

				expect(getSentConfig(1)).toEqual(expect.objectContaining({ url: resolvedUrl }));
			});
		});

		describe('when the redirect target is another host of the source', () => {
			const setup = (status: number) => {
				const contentTypeHeader = { 'Content-Type': 'application/json' };
				const { request } = setupRequest({ headers: { ...contentTypeHeader, 'x-token': 'visitor' } });
				mockLinkChecks(true, true);
				mockResponse(status, '', 'https://bra.source.test/graphql');
				mockResponse(200, 'final');

				return { request, contentTypeHeader };
			};

			it('should send only the content type of the caller with the kept body', async () => {
				const { request, contentTypeHeader } = setup(307);

				await service.request(request);

				expect(getSentConfig(1)).toEqual(expect.objectContaining({ headers: contentTypeHeader, data: request.body }));
			});

			it('should send no header of the caller without the body', async () => {
				const { request } = setup(302);

				await service.request(request);

				expect(getSentConfig(1)).toEqual(expect.objectContaining({ headers: {}, data: undefined }));
			});
		});

		describe('when the URL of the request is not a link of the source', () => {
			const setup = () => {
				const { request } = setupRequest();
				mockLinkChecks(false);

				return { request };
			};

			it('should reject the request and send nothing', async () => {
				const { request } = setup();

				await expectRejected(request, BoardImportJobLogReason.SOURCE_LINK_REJECTED);

				expect(axiosInstance.request).not.toHaveBeenCalled();
			});
		});

		describe('when the redirect target is not a link of the source', () => {
			const setup = () => {
				const location = 'https://evil.example/';
				const { request } = setupRequest();
				mockLinkChecks(true, false);
				mockResponse(302, '', location);

				return { request, location };
			};

			it('should check the redirect target and send no second request', async () => {
				const { request, location } = setup();

				await expectRejected(request, BoardImportJobLogReason.SOURCE_LINK_REJECTED);

				expect(sourceService.findHostEntry).toHaveBeenLastCalledWith(location, request.sourceType, 'boardHosts');
				expect(axiosInstance.request).toHaveBeenCalledTimes(1);
			});
		});

		describe('when the agent rejects an address of the host', () => {
			const setup = () => {
				const { request } = setupRequest();
				mockLinkChecks(true);
				axiosInstance.request.mockRejectedValueOnce(
					new AxiosError(
						'DNS lookup 10.0.0.5(family:4, host:www.source.example) is not allowed. Because, It is private IP address.'
					)
				);

				return { request };
			};

			it('should reject the request', async () => {
				const { request } = setup();

				await expectRejected(request, BoardImportJobLogReason.SOURCE_LINK_REJECTED);
			});
		});

		describe('when the redirect target is not a URL', () => {
			const setup = () => {
				const { request } = setupRequest();
				mockLinkChecks(true);
				mockResponse(302, '', 'https://');

				return { request };
			};

			it('should reject the request', async () => {
				const { request } = setup();

				await expectRejected(request, BoardImportJobLogReason.SOURCE_LINK_REJECTED);
			});
		});

		describe('when a redirect status has no location', () => {
			const setup = () => {
				const { request } = setupRequest();
				const response = { status: 302, body: 'no location', url: request.url };
				mockLinkChecks(true);
				mockResponse(response.status, response.body);

				return { request, response };
			};

			it('should return the answer', async () => {
				const { request, response } = setup();

				const result = await service.request(request);

				expect(result).toEqual(response);
			});
		});

		describe('when the source redirects more often than permitted', () => {
			const setup = () => {
				const { request } = setupRequest();
				const requestCount = config.maxRedirects + 1;
				mockLinkChecks(...Array<boolean>(requestCount).fill(true));
				for (let i = 0; i < requestCount; i += 1) {
					mockResponse(302, '', '/again');
				}

				return { request, requestCount };
			};

			it('should reject the request after the permitted redirects', async () => {
				const { request, requestCount } = setup();

				await expectRejected(request, BoardImportJobLogReason.SOURCE_TOO_MANY_REDIRECTS);

				expect(axiosInstance.request).toHaveBeenCalledTimes(requestCount);
			});
		});

		describe('when the answer is larger than the limit', () => {
			const setup = () => {
				const { request } = setupRequest();
				mockLinkChecks(true);
				axiosInstance.request.mockRejectedValueOnce(
					new AxiosError('maxContentLength size of 10485760 exceeded', AxiosError.ERR_BAD_RESPONSE)
				);

				return { request };
			};

			it('should reject the request', async () => {
				const { request } = setup();

				await expectRejected(request, BoardImportJobLogReason.SOURCE_RESPONSE_TOO_LARGE);
			});
		});

		describe.each([
			['no code', undefined],
			['a code that is not a constant', 'failed for https://www.source.example'],
		])('when the request fails with %s', (_, code?: string) => {
			const setup = () => {
				const { request } = setupRequest();
				mockLinkChecks(true);
				axiosInstance.request.mockRejectedValueOnce(new AxiosError('failed', code));

				return { request };
			};

			it('should throw an error without the code', async () => {
				const { request } = setup();

				const error = await service.request(request).catch((e: unknown) => e);

				expect(error).toBeInstanceOf(BoardImportSourceTemporaryError);
				expect(error).toHaveProperty('detail', 'request failed');
			});
		});

		describe('when the request fails with a network error or a timeout', () => {
			const setup = (code: string) => {
				const { request } = setupRequest();
				mockLinkChecks(true);
				axiosInstance.request.mockRejectedValueOnce(
					new AxiosError(`failed for ${request.url}`, code, { url: request.url, headers: new AxiosHeaders() })
				);

				return { request };
			};

			it.each([AxiosError.ECONNABORTED, AxiosError.ETIMEDOUT, 'ECONNRESET'])(
				'should throw an error without the URL for the code %s',
				async (code: string) => {
					const { request } = setup(code);

					const error = await service.request(request).catch((e: unknown) => e);

					expect(error).toBeInstanceOf(BoardImportSourceTemporaryError);
					expect(error).toHaveProperty('detail', `request failed with ${code}`);
					expect(error).not.toBeInstanceOf(AxiosError);
					expect(error).toEqual(expect.objectContaining({ message: expect.not.stringContaining('source.example') }));
					expect(error).not.toHaveProperty('cause');
				}
			);
		});

		describe('when the signal is aborted', () => {
			const setup = () => {
				const abortController = new AbortController();
				abortController.abort();
				const { request } = setupRequest({ signal: abortController.signal });

				return { request };
			};

			it('should throw before the first request', async () => {
				const { request } = setup();

				await expect(service.request(request)).rejects.toThrow();

				expect(sourceService.findHostEntry).not.toHaveBeenCalled();
				expect(axiosInstance.request).not.toHaveBeenCalled();
			});
		});

		describe('when two requests go to the same host', () => {
			const setup = () => {
				jest.useFakeTimers();
				const minIntervalInMilliseconds = 500;
				config.minIntervalInMilliseconds = minIntervalInMilliseconds;
				const { request } = setupRequest({ url: 'https://same-host.source.example/graphql' });
				sourceService.findHostEntry.mockReturnValue('same-host.source.example');
				mockResponse(200);
				mockResponse(200);

				return { request, minIntervalInMilliseconds };
			};

			it('should send the second request only after the minimum interval', async () => {
				const { request, minIntervalInMilliseconds } = setup();

				await service.request(request);
				const secondResult = service.request(request);
				await jest.advanceTimersByTimeAsync(minIntervalInMilliseconds - 1);
				const callsBeforeInterval = axiosInstance.request.mock.calls.length;
				await jest.advanceTimersByTimeAsync(1);
				await secondResult;

				expect(callsBeforeInterval).toEqual(1);
				expect(axiosInstance.request).toHaveBeenCalledTimes(2);
			});
		});

		describe('when two requests go to different subdomains of one host entry', () => {
			const setup = () => {
				jest.useFakeTimers();
				const minIntervalInMilliseconds = 500;
				config.minIntervalInMilliseconds = minIntervalInMilliseconds;
				const { request: firstRequest } = setupRequest({ url: 'https://first-school.wildcard.example/graphql' });
				const { request: secondRequest } = setupRequest({ url: 'https://second-school.wildcard.example/graphql' });
				sourceService.findHostEntry.mockReturnValue('*.wildcard.example');
				mockResponse(200);
				mockResponse(200);

				return { firstRequest, secondRequest, minIntervalInMilliseconds };
			};

			it('should send the second request only after the minimum interval', async () => {
				const { firstRequest, secondRequest, minIntervalInMilliseconds } = setup();

				await service.request(firstRequest);
				const secondResult = service.request(secondRequest);
				await jest.advanceTimersByTimeAsync(minIntervalInMilliseconds - 1);
				const callsBeforeInterval = axiosInstance.request.mock.calls.length;
				await jest.advanceTimersByTimeAsync(1);
				await secondResult;

				expect(callsBeforeInterval).toEqual(1);
				expect(axiosInstance.request).toHaveBeenCalledTimes(2);
			});
		});

		describe('when a waiting request aborts', () => {
			const setup = () => {
				jest.useFakeTimers();
				const minIntervalInMilliseconds = 500;
				config.minIntervalInMilliseconds = minIntervalInMilliseconds;
				const url = 'https://abort-in-queue.source.example/graphql';
				const { request: firstRequest } = setupRequest({ url });
				const abortController = new AbortController();
				const { request: abortedRequest } = setupRequest({ url, signal: abortController.signal });
				const { request: lastRequest } = setupRequest({ url });
				sourceService.findHostEntry.mockReturnValue('abort-in-queue.source.example');
				mockResponse(200);
				mockResponse(200);

				const reason = new Error('check aborted');

				return { firstRequest, abortedRequest, lastRequest, abortController, reason, minIntervalInMilliseconds };
			};

			it('should send the request behind it at the free time that the aborted request did not take', async () => {
				const { firstRequest, abortedRequest, lastRequest, abortController, reason, minIntervalInMilliseconds } =
					setup();

				await service.request(firstRequest);
				const abortedResult = service.request(abortedRequest).catch((e: unknown) => e);
				const lastResult = service.request(lastRequest);
				await jest.advanceTimersByTimeAsync(1);
				abortController.abort(reason);
				await jest.advanceTimersByTimeAsync(minIntervalInMilliseconds - 2);
				const callsBeforeInterval = axiosInstance.request.mock.calls.length;
				await jest.advanceTimersByTimeAsync(1);
				await lastResult;

				expect(await abortedResult).toBe(reason);
				expect(callsBeforeInterval).toEqual(1);
				expect(axiosInstance.request).toHaveBeenCalledTimes(2);
			});
		});

		describe('when requests go to new subdomains of one host entry', () => {
			const setup = () => {
				const requests = ['one', 'two', 'three'].map(
					(subdomain) => setupRequest({ url: `https://${subdomain}.growing.example/graphql` }).request
				);
				sourceService.findHostEntry.mockReturnValue('*.growing.example');
				requests.forEach(() => mockResponse(200));
				const nextRequestTimes = Reflect.get(service, 'nextRequestTimes') as Map<string, number>;
				const keyCountBefore = nextRequestTimes.size;

				return { requests, nextRequestTimes, keyCountBefore };
			};

			it('should keep one request time for the host entry', async () => {
				const { requests, nextRequestTimes, keyCountBefore } = setup();

				for (const request of requests) {
					await service.request(request);
				}

				expect(nextRequestTimes.size).toEqual(keyCountBefore + 1);
				expect(nextRequestTimes.has('*.growing.example')).toBe(true);
			});
		});

		describe('when two requests go to hosts of different host entries', () => {
			const setup = () => {
				jest.useFakeTimers();
				config.minIntervalInMilliseconds = 500;
				const { request: firstRequest } = setupRequest({ url: 'https://first-host.source.example/graphql' });
				const { request: secondRequest } = setupRequest({ url: 'https://second-host.source.example/graphql' });
				sourceService.findHostEntry
					.mockReturnValueOnce('first-host.source.example')
					.mockReturnValueOnce('second-host.source.example');
				mockResponse(200);
				mockResponse(200);

				return { firstRequest, secondRequest };
			};

			it('should send the second request without a wait', async () => {
				const { firstRequest, secondRequest } = setup();

				await service.request(firstRequest);
				await service.request(secondRequest);

				expect(axiosInstance.request).toHaveBeenCalledTimes(2);
			});
		});

		describe('when the host of the requests has an own minimum interval', () => {
			const setup = () => {
				jest.useFakeTimers();
				const minIntervalOfHostInMilliseconds = 2000;
				config.minIntervalInMilliseconds = 500;
				config.minIntervalsByHost = [`slow-host.slow.example=${minIntervalOfHostInMilliseconds}`];
				const { request } = setupRequest({ url: 'https://slow-host.slow.example/graphql' });
				sourceService.findHostEntry.mockReturnValue('*.slow.example');
				mockResponse(200);
				mockResponse(200);

				return { request, minIntervalOfHostInMilliseconds };
			};

			it('should send the second request only after the interval of the host', async () => {
				const { request, minIntervalOfHostInMilliseconds } = setup();

				await service.request(request);
				const secondResult = service.request(request);
				await jest.advanceTimersByTimeAsync(minIntervalOfHostInMilliseconds - 1);
				const callsBeforeInterval = axiosInstance.request.mock.calls.length;
				await jest.advanceTimersByTimeAsync(1);
				await secondResult;

				expect(callsBeforeInterval).toEqual(1);
				expect(axiosInstance.request).toHaveBeenCalledTimes(2);
			});
		});

		describe('when the source redirects to the same host', () => {
			const setup = () => {
				jest.useFakeTimers();
				const minIntervalInMilliseconds = 500;
				config.minIntervalInMilliseconds = minIntervalInMilliseconds;
				const { request } = setupRequest({ url: 'https://redirect-host.source.example/start' });
				sourceService.findHostEntry.mockReturnValue('redirect-host.source.example');
				mockResponse(302, '', 'https://redirect-host.source.example/final');
				mockResponse(200);

				return { request, minIntervalInMilliseconds };
			};

			it('should send the request to the redirect target only after the minimum interval', async () => {
				const { request, minIntervalInMilliseconds } = setup();

				const result = service.request(request);
				await jest.advanceTimersByTimeAsync(minIntervalInMilliseconds - 1);
				const callsBeforeInterval = axiosInstance.request.mock.calls.length;
				await jest.advanceTimersByTimeAsync(1);
				await result;

				expect(callsBeforeInterval).toEqual(1);
				expect(axiosInstance.request).toHaveBeenCalledTimes(2);
			});
		});

		describe('when the source answers two times with a temporary error and then with status 200', () => {
			// Each test needs an own host, because the service keeps the next request time of a host.
			let hostNumber = 0;

			const setup = (status: number) => {
				jest.useFakeTimers();
				const retryDelayInMilliseconds = 1000;
				config.maxRetries = 2;
				config.retryDelayInMilliseconds = retryDelayInMilliseconds;
				hostNumber += 1;
				const { request } = setupRequest({ url: `https://backoff-${hostNumber}.source.example/graphql` });
				const body = '{"data":{}}';
				mockLinkChecks(true);
				mockResponse(status, 'error');
				mockResponse(status, 'error');
				mockResponse(200, body);

				return { request, body, retryDelayInMilliseconds };
			};

			it.each([408, 429, 500, 503])('should return the last answer for the status %s', async (status: number) => {
				const { request, body, retryDelayInMilliseconds } = setup(status);

				const result = service.request(request);
				await jest.advanceTimersByTimeAsync(3 * retryDelayInMilliseconds);

				await expect(result).resolves.toEqual({ status: 200, body, url: request.url });
			});

			it('should wait twice as long before the second retry as before the first retry', async () => {
				const { request, retryDelayInMilliseconds } = setup(503);

				const result = service.request(request);
				await jest.advanceTimersByTimeAsync(retryDelayInMilliseconds - 1);
				const callsBeforeFirstDelay = axiosInstance.request.mock.calls.length;
				await jest.advanceTimersByTimeAsync(1);
				const callsAfterFirstDelay = axiosInstance.request.mock.calls.length;
				await jest.advanceTimersByTimeAsync(2 * retryDelayInMilliseconds - 1);
				const callsBeforeSecondDelay = axiosInstance.request.mock.calls.length;
				await jest.advanceTimersByTimeAsync(1);
				await result;

				expect(callsBeforeFirstDelay).toEqual(1);
				expect(callsAfterFirstDelay).toEqual(2);
				expect(callsBeforeSecondDelay).toEqual(2);
				expect(axiosInstance.request).toHaveBeenCalledTimes(3);
			});
		});

		describe('when the source answers with a temporary error more often than retries are permitted', () => {
			const setup = () => {
				jest.useFakeTimers();
				const maxRetries = 2;
				config.maxRetries = maxRetries;
				const { request } = setupRequest({ url: 'https://always-failing.source.example/graphql' });
				mockLinkChecks(true);
				for (let i = 0; i <= maxRetries; i += 1) {
					mockResponse(503, 'error');
				}
				const requestCount = maxRetries + 1;

				return { request, requestCount };
			};

			it('should throw an error that permits a new attempt after the last retry', async () => {
				const { request, requestCount } = setup();

				const result = service.request(request).catch((e: unknown) => e);
				await jest.runAllTimersAsync();
				const error = await result;

				expect(error).toBeInstanceOf(Error);
				expect(error).not.toBeInstanceOf(BoardImportJobRejectedError);
				expect(axiosInstance.request).toHaveBeenCalledTimes(requestCount);
			});
		});

		describe('when the exponential delay is above the maximum retry delay', () => {
			const setup = () => {
				jest.useFakeTimers();
				const maxRetryDelayInSeconds = 3;
				config.maxRetries = 1;
				config.retryDelayInMilliseconds = 10000;
				config.maxRetryDelayInSeconds = maxRetryDelayInSeconds;
				const { request } = setupRequest({ url: 'https://capped-delay.source.example/graphql' });
				mockLinkChecks(true);
				mockResponse(503, 'error');
				mockResponse(200);

				return { request, maxRetryDelayInSeconds };
			};

			it('should wait only for the maximum retry delay', async () => {
				const { request, maxRetryDelayInSeconds } = setup();

				const result = service.request(request);
				await jest.advanceTimersByTimeAsync(maxRetryDelayInSeconds * 1000);
				await result;

				expect(axiosInstance.request).toHaveBeenCalledTimes(2);
			});
		});

		describe('when the source names a wait time in the Retry-After header', () => {
			const now = new Date('2026-01-01T00:00:00.000Z');
			const retryAfterInSeconds = 5;
			const retryAfterDate = new Date(now.getTime() + retryAfterInSeconds * 1000).toUTCString();

			const setup = (host: string, retryAfter: string) => {
				jest.useFakeTimers({ now });
				config.maxRetries = 1;
				config.retryDelayInMilliseconds = 1000;
				const { request } = setupRequest({ url: `https://${host}/graphql` });
				mockLinkChecks(true);
				mockResponseWithRetryAfter(429, retryAfter);
				mockResponse(200);

				return { request };
			};

			it.each([
				['a number of seconds', 'retry-after-seconds.source.example', String(retryAfterInSeconds)],
				['a date', 'retry-after-date.source.example', retryAfterDate],
			])('should send the retry only after this time for %s', async (_name, host, retryAfter) => {
				const { request } = setup(host, retryAfter);

				const result = service.request(request);
				await jest.advanceTimersByTimeAsync(retryAfterInSeconds * 1000 - 1);
				const callsBeforeDelay = axiosInstance.request.mock.calls.length;
				await jest.advanceTimersByTimeAsync(1);
				await result;

				expect(callsBeforeDelay).toEqual(1);
				expect(axiosInstance.request).toHaveBeenCalledTimes(2);
			});
		});

		describe('when the Retry-After header is not a number of seconds and not a date', () => {
			const setup = (retryAfter: string, host: string) => {
				jest.useFakeTimers();
				const retryDelayInMilliseconds = 1000;
				config.maxRetries = 1;
				config.retryDelayInMilliseconds = retryDelayInMilliseconds;
				const { request } = setupRequest({ url: `https://${host}/graphql` });
				mockLinkChecks(true);
				mockResponseWithRetryAfter(503, retryAfter);
				mockResponse(200);

				return { request, retryDelayInMilliseconds };
			};

			it.each([
				['soon', 'retry-after-text.source.example'],
				['1.5', 'retry-after-decimal.source.example'],
			])('should send the retry only after the exponential delay for %s', async (retryAfter, host) => {
				const { request, retryDelayInMilliseconds } = setup(retryAfter, host);

				const result = service.request(request);
				await jest.advanceTimersByTimeAsync(retryDelayInMilliseconds - 1);
				const callsBeforeDelay = axiosInstance.request.mock.calls.length;
				await jest.advanceTimersByTimeAsync(1);
				await result;

				expect(callsBeforeDelay).toEqual(1);
				expect(axiosInstance.request).toHaveBeenCalledTimes(2);
			});
		});

		describe('when the wait time of the Retry-After header is above the maximum retry delay', () => {
			const setup = () => {
				jest.useFakeTimers();
				config.maxRetries = 3;
				config.maxRetryDelayInSeconds = 30;
				const { request } = setupRequest({ url: 'https://retry-after-long.source.example/graphql' });
				mockLinkChecks(true);
				mockResponseWithRetryAfter(429, '31');

				return { request };
			};

			it('should throw an error that permits a new attempt and not send a retry', async () => {
				const { request } = setup();

				const error = await service.request(request).catch((e: unknown) => e);

				expect(error).toBeInstanceOf(Error);
				expect(error).not.toBeInstanceOf(BoardImportJobRejectedError);
				expect(axiosInstance.request).toHaveBeenCalledTimes(1);
			});
		});

		describe('when the attempt fails on a Retry-After header above the maximum retry delay', () => {
			const setup = () => {
				jest.useFakeTimers();
				const retryAfterInSeconds = 86400;
				config.maxRetries = 3;
				config.maxRetryDelayInSeconds = 30;
				const { request } = setupRequest({ url: 'https://retry-after-next-request.source.example/graphql' });
				mockLinkChecks(true, true);
				mockResponseWithRetryAfter(429, String(retryAfterInSeconds));
				mockResponse(200);

				return { request, maxRetryDelayInSeconds: config.maxRetryDelayInSeconds };
			};

			it('should send the next request to the host after the maximum retry delay', async () => {
				const { request, maxRetryDelayInSeconds } = setup();

				await service.request(request).catch(() => undefined);
				const nextResult = service.request(request);
				await jest.advanceTimersByTimeAsync(maxRetryDelayInSeconds * 1000 - 1);
				const callsBeforeDelay = axiosInstance.request.mock.calls.length;
				await jest.advanceTimersByTimeAsync(1);
				await nextResult;

				expect(callsBeforeDelay).toEqual(1);
				expect(axiosInstance.request).toHaveBeenCalledTimes(2);
			});
		});

		describe('when the signal aborts while the request with a temporary error runs', () => {
			const setup = () => {
				jest.useFakeTimers();
				const abortController = new AbortController();
				const reason = new Error('job aborted');
				config.maxRetries = 1;
				const { request } = setupRequest({
					url: 'https://abort-during-request.source.example/graphql',
					signal: abortController.signal,
				});
				mockLinkChecks(true);
				axiosInstance.request.mockImplementationOnce(() => {
					abortController.abort(reason);

					return Promise.resolve(axiosResponseFactory.build({ status: 503, data: 'error' }));
				});

				return { request, reason };
			};

			it('should throw the reason of the abort without a wait', async () => {
				const { request, reason } = setup();

				const error = await service.request(request).catch((e: unknown) => e);

				expect(error).toBe(reason);
				expect(axiosInstance.request).toHaveBeenCalledTimes(1);
			});
		});

		describe('when the signal aborts during the wait for a retry', () => {
			const setup = () => {
				jest.useFakeTimers();
				const abortController = new AbortController();
				config.maxRetries = 1;
				const { request } = setupRequest({
					url: 'https://abort-during-wait.source.example/graphql',
					signal: abortController.signal,
				});
				mockLinkChecks(true);
				mockResponse(503, 'error');

				const reason = new Error('job aborted');

				return { request, abortController, reason };
			};

			it('should throw the reason of the abort and not send a retry', async () => {
				const { request, abortController, reason } = setup();

				const result = service.request(request).catch((e: unknown) => e);
				await jest.advanceTimersByTimeAsync(1);
				abortController.abort(reason);
				const error = await result;
				await jest.runAllTimersAsync();

				expect(error).toBe(reason);
				expect(axiosInstance.request).toHaveBeenCalledTimes(1);
			});
		});
	});

	describe('requestFilePage', () => {
		const setupPageRequest = (props: Partial<BoardImportSourceFilePageRequest> = {}) => {
			const request: BoardImportSourceFilePageRequest = {
				url: 'https://files.source.example/file/video.mp4/key',
				sourceType: 'test-source',
				maxSizeInBytes: 1000,
				signal: new AbortController().signal,
				...props,
			};

			return { request };
		};

		const mockFileLinkChecks = (...results: boolean[]): void => {
			results.forEach((result) =>
				sourceService.findHostEntry.mockImplementationOnce((url) => (result ? getExactHostEntry(url) : undefined))
			);
		};

		const mockPageResponse = (status: number, headers: Record<string, string>, chunks = ['<html>', '</html>']) => {
			const data = Readable.from(chunks.map((chunk) => Buffer.from(chunk)));
			axiosInstance.request.mockResolvedValueOnce(axiosResponseFactory.build({ status, data, headers }));

			return { data };
		};

		const expectPageRejected = async (
			request: BoardImportSourceFilePageRequest,
			reason: BoardImportJobLogReason
		): Promise<void> => {
			const error = await service.requestFilePage(request).catch((e: unknown) => e);

			expect(error).toBeInstanceOf(BoardImportJobRejectedError);
			expect(error).toHaveProperty('reason', reason);
		};

		describe('when the file host answers with an HTML page', () => {
			const setup = () => {
				const { request } = setupPageRequest();
				const status = 200;
				const body = '<html></html>';
				mockFileLinkChecks(true);
				mockPageResponse(status, { 'content-type': 'Text/HTML; charset=UTF-8' });

				return { request, status, body };
			};

			it('should return the status and the body', async () => {
				const { request, status, body } = setup();

				const result = await service.requestFilePage(request);

				expect(result).toEqual({ status, url: request.url, body });
			});

			it('should check the URL against the file hosts of the source', async () => {
				const { request } = setup();

				await service.requestFilePage(request);

				expect(sourceService.findHostEntry).toHaveBeenCalledWith(request.url, request.sourceType, 'fileHosts');
				expect(sourceService.findHostEntry).not.toHaveBeenCalledWith(
					expect.anything(),
					expect.anything(),
					'boardHosts'
				);
			});

			it('should send a GET request as a stream, without headers, body, automatic redirects or a proxy', async () => {
				const { request } = setup();

				await service.requestFilePage(request);

				expect(getSentConfig(0)).toEqual(
					expect.objectContaining({
						method: 'GET',
						url: request.url,
						headers: {},
						data: undefined,
						maxRedirects: 0,
						proxy: false,
						responseType: 'stream',
					})
				);
			});
		});

		describe('when the file host answers with a file', () => {
			const setup = () => {
				const { request } = setupPageRequest();
				const status = 200;
				mockFileLinkChecks(true);
				const { data } = mockPageResponse(status, { 'content-type': 'image/png' });

				return { request, status, data };
			};

			it('should return the status without a body and not read the file', async () => {
				const { request, status, data } = setup();

				const result = await service.requestFilePage(request);

				expect(result).toEqual({ status, url: request.url });
				expect(data.destroyed).toBe(true);
			});
		});

		describe('when the answer has no content type', () => {
			const setup = () => {
				const { request } = setupPageRequest();
				const status = 200;
				mockFileLinkChecks(true);
				const { data } = mockPageResponse(status, {});

				return { request, status, data };
			};

			it('should return the status without a body and not read the answer', async () => {
				const { request, status, data } = setup();

				const result = await service.requestFilePage(request);

				expect(result).toEqual({ status, url: request.url });
				expect(data.destroyed).toBe(true);
			});
		});

		describe('when the file host answers with an HTML page and a status other than 200', () => {
			const setup = () => {
				const { request } = setupPageRequest({ maxSizeInBytes: 1 });
				const status = 404;
				mockFileLinkChecks(true);
				const { data } = mockPageResponse(status, { 'content-type': 'text/html' });

				return { request, status, data };
			};

			it('should return the status without a body and not read the page', async () => {
				const { request, status, data } = setup();

				const result = await service.requestFilePage(request);

				expect(result).toEqual({ status, url: request.url });
				expect(data.destroyed).toBe(true);
			});
		});

		describe('when the file host redirects to an HTML page on a file host', () => {
			const setup = () => {
				const location = 'https://other.source.example/page';
				const { request } = setupPageRequest();
				mockFileLinkChecks(true, true);
				mockPageResponse(302, { location });
				mockPageResponse(200, { 'content-type': 'text/html' });

				return { request, location };
			};

			it('should check the redirect target and return the page', async () => {
				const { request, location } = setup();

				const result = await service.requestFilePage(request);

				expect(sourceService.findHostEntry).toHaveBeenLastCalledWith(location, request.sourceType, 'fileHosts');
				expect(result).toEqual({ status: 200, url: location, body: '<html></html>' });
			});
		});

		describe('when the URL is not a link to a file host of the source', () => {
			const setup = () => {
				const { request } = setupPageRequest();
				mockFileLinkChecks(false);

				return { request };
			};

			it('should reject the request and send nothing', async () => {
				const { request } = setup();

				await expectPageRejected(request, BoardImportJobLogReason.SOURCE_LINK_REJECTED);

				expect(axiosInstance.request).not.toHaveBeenCalled();
			});
		});

		describe('when the redirect target is not a link to a file host of the source', () => {
			const setup = () => {
				const { request } = setupPageRequest();
				mockFileLinkChecks(true, false);
				mockPageResponse(302, { location: 'https://evil.example/' });

				return { request };
			};

			it('should reject the request and send no second request', async () => {
				const { request } = setup();

				await expectPageRejected(request, BoardImportJobLogReason.SOURCE_LINK_REJECTED);

				expect(axiosInstance.request).toHaveBeenCalledTimes(1);
			});
		});

		describe('when the page is larger than the limit of the caller', () => {
			const setup = () => {
				const { request } = setupPageRequest({ maxSizeInBytes: 10 });
				mockFileLinkChecks(true);
				const { data } = mockPageResponse(200, { 'content-type': 'text/html' }, ['12345678', '901']);

				return { request, data };
			};

			it('should reject the request and stop to read the page', async () => {
				const { request, data } = setup();

				await expectPageRejected(request, BoardImportJobLogReason.SOURCE_RESPONSE_TOO_LARGE);

				expect(data.destroyed).toBe(true);
			});
		});

		describe('when the limit of the caller is above the limit of the config', () => {
			const setup = () => {
				const { request } = setupPageRequest({ maxSizeInBytes: config.maxResponseSizeInBytes * 2 });
				mockFileLinkChecks(true);
				const chunk = 'a'.repeat(config.maxResponseSizeInBytes / 2 + 1);
				mockPageResponse(200, { 'content-type': 'text/html' }, [chunk, chunk]);

				return { request };
			};

			it('should reject a page above the limit of the config', async () => {
				const { request } = setup();

				await expectPageRejected(request, BoardImportJobLogReason.SOURCE_RESPONSE_TOO_LARGE);
			});
		});

		describe('when the stream of the page fails', () => {
			const setup = () => {
				const { request } = setupPageRequest();
				mockFileLinkChecks(true);
				const data = new Readable({
					read(): void {
						this.destroy(new Error(`failed for ${request.url}`));
					},
				});
				axiosInstance.request.mockResolvedValueOnce(
					axiosResponseFactory.build({ status: 200, data, headers: { 'content-type': 'text/html' } })
				);

				return { request };
			};

			it('should reject with an error that does not contain the URL and is not a rejection of the job', async () => {
				const { request } = setup();

				const error = await service.requestFilePage(request).catch((e: unknown) => e);

				expect(error).toBeInstanceOf(Error);
				expect(error).not.toBeInstanceOf(BoardImportJobRejectedError);
				expect(String(error)).not.toContain(request.url);
			});
		});

		describe('when the file host answers with a status for a temporary error', () => {
			const setup = () => {
				const { request } = setupPageRequest();
				mockFileLinkChecks(true);
				mockPageResponse(503, { 'content-type': 'text/html' });

				return { request };
			};

			it('should reject with an error that is not a rejection of the job', async () => {
				const { request } = setup();

				const error = await service.requestFilePage(request).catch((e: unknown) => e);

				expect(error).toBeInstanceOf(Error);
				expect(error).not.toBeInstanceOf(BoardImportJobRejectedError);
			});
		});
	});

	describe('requestFile', () => {
		const setupFileRequest = (props: Partial<BoardImportSourceFileRequest> = {}) => {
			const request: BoardImportSourceFileRequest = {
				url: 'https://files.source.example/attachments/1?signature=abc',
				sourceType: 'test-source',
				signal: new AbortController().signal,
				maxSizeInBytes: Number.MAX_SAFE_INTEGER,
				...props,
			};

			return { request };
		};

		const mockFileLinkChecks = (...results: boolean[]): void => {
			results.forEach((result) =>
				sourceService.findHostEntry.mockImplementationOnce((url) => (result ? getExactHostEntry(url) : undefined))
			);
		};

		const mockFileResponse = (status: number, location?: string): Readable => {
			const data = Readable.from(['file ', 'content']);
			const headers = location === undefined ? {} : { location };
			axiosInstance.request.mockResolvedValueOnce(axiosResponseFactory.build({ status, data, headers }));

			return data;
		};

		const expectFileRejected = async (
			request: BoardImportSourceFileRequest,
			reason: BoardImportJobLogReason
		): Promise<void> => {
			const error = await service.requestFile(request).catch((e: unknown) => e);

			expect(error).toBeInstanceOf(BoardImportJobRejectedError);
			expect(error).toHaveProperty('reason', reason);
		};

		describe('when the source answers with status 200', () => {
			const setup = () => {
				const { request } = setupFileRequest();
				mockFileLinkChecks(true);
				mockFileResponse(200);
				const expectedContent = 'file content';

				return { request, expectedContent };
			};

			it('should return a stream with the content of the file', async () => {
				const { request, expectedContent } = setup();

				const result = await service.requestFile(request);

				await expect(text(result)).resolves.toEqual(expectedContent);
			});

			it('should check the URL against the file hosts of the source and not against its board hosts', async () => {
				const { request } = setup();

				const result = await service.requestFile(request);
				result.destroy();

				expect(sourceService.findHostEntry).toHaveBeenCalledWith(request.url, request.sourceType, 'fileHosts');
				expect(sourceService.findHostEntry).not.toHaveBeenCalledWith(
					expect.anything(),
					expect.anything(),
					'boardHosts'
				);
			});

			it('should send a GET request as a stream, without automatic redirects, a proxy or a size limit', async () => {
				const { request } = setup();

				const result = await service.requestFile(request);
				result.destroy();

				expect(getSentConfig(0)).toEqual({
					method: 'GET',
					url: request.url,
					headers: {},
					httpsAgent: expect.any(RequestFilteringHttpsAgent),
					maxRedirects: 0,
					proxy: false,
					responseType: 'stream',
					validateStatus: expect.any(Function),
					timeout: config.requestTimeoutInSeconds * 1000,
					signal: expect.any(AbortSignal),
				});
			});
		});

		describe('when the URL is not a link to a file host of the source', () => {
			const setup = () => {
				const { request } = setupFileRequest({ url: 'https://www.source.example/attachments/1' });
				mockFileLinkChecks(false);

				return { request };
			};

			it('should reject the request and send nothing', async () => {
				const { request } = setup();

				await expectFileRejected(request, BoardImportJobLogReason.SOURCE_LINK_REJECTED);

				expect(axiosInstance.request).not.toHaveBeenCalled();
			});
		});

		describe('when the URL is not parseable', () => {
			it('should reject the request and send nothing', async () => {
				const { request } = setupFileRequest({ url: 'not a link' });

				await expectFileRejected(request, BoardImportJobLogReason.SOURCE_LINK_REJECTED);

				expect(axiosInstance.request).not.toHaveBeenCalled();
			});
		});

		describe('when the source answers with a status for a temporary error', () => {
			it.each([408, 429, 500, 503])(
				'should close the answer and throw an error that permits a new attempt for status %s',
				async (status: number) => {
					const { request } = setupFileRequest();
					mockFileLinkChecks(true);
					const data = mockFileResponse(status);

					const error = await service.requestFile(request).catch((e: unknown) => e);

					expect(error).toBeInstanceOf(Error);
					expect(error).not.toBeInstanceOf(BoardImportJobRejectedError);
					expect(data.destroyed).toBe(true);
				}
			);
		});

		describe('when the source answers with a temporary error and then with status 200', () => {
			const setup = () => {
				jest.useFakeTimers();
				const retryDelayInMilliseconds = 1000;
				config.maxRetries = 1;
				config.retryDelayInMilliseconds = retryDelayInMilliseconds;
				const { request } = setupFileRequest({ url: 'https://backoff.files.source.example/attachments/1' });
				mockFileLinkChecks(true);
				const failedAnswer = mockFileResponse(503);
				mockFileResponse(200);
				const content = 'file content';

				return { request, failedAnswer, content, retryDelayInMilliseconds };
			};

			it('should close the first answer and return the file of the retry', async () => {
				const { request, failedAnswer, content, retryDelayInMilliseconds } = setup();

				const result = service.requestFile(request);
				await jest.advanceTimersByTimeAsync(retryDelayInMilliseconds);
				const file = await result;
				jest.useRealTimers();

				await expect(text(file)).resolves.toEqual(content);
				expect(failedAnswer.destroyed).toBe(true);
			});
		});

		describe('when the source answers with another status', () => {
			it.each([204, 403, 404])('should close the answer and reject the file for status %s', async (status: number) => {
				const { request } = setupFileRequest();
				mockFileLinkChecks(true);
				const data = mockFileResponse(status);

				await expectFileRejected(request, BoardImportJobLogReason.SOURCE_FILE_NOT_READABLE);

				expect(data.destroyed).toBe(true);
			});
		});

		describe('when the source redirects to another file host', () => {
			const setup = () => {
				const { request } = setupFileRequest();
				const targetUrl = 'https://eu.files.source.example/attachments/1';
				mockFileLinkChecks(true, true);
				mockFileResponse(302, targetUrl);
				mockFileResponse(200);

				return { request, targetUrl };
			};

			it('should check the redirect target and load the file from it', async () => {
				const { request, targetUrl } = setup();

				const result = await service.requestFile(request);
				result.destroy();

				expect(sourceService.findHostEntry).toHaveBeenLastCalledWith(targetUrl, request.sourceType, 'fileHosts');
				expect(getSentConfig(1).url).toEqual(targetUrl);
			});
		});

		describe('when the redirect target is not a link to a file host of the source', () => {
			const setup = () => {
				const { request } = setupFileRequest();
				mockFileLinkChecks(true, false);
				mockFileResponse(302, 'https://file-storage-svc/api/v3/file');

				return { request };
			};

			it('should reject the request and not follow the redirect', async () => {
				const { request } = setup();

				await expectFileRejected(request, BoardImportJobLogReason.SOURCE_LINK_REJECTED);

				expect(axiosInstance.request).toHaveBeenCalledTimes(1);
			});
		});

		describe('when the source redirects more often than permitted', () => {
			const setup = () => {
				const { request } = setupFileRequest();
				const requestCount = config.maxRedirects + 1;
				for (let i = 0; i < requestCount; i += 1) {
					mockFileLinkChecks(true);
					mockFileResponse(302, '/next');
				}

				return { request, requestCount };
			};

			it('should reject the request', async () => {
				const { request, requestCount } = setup();

				await expectFileRejected(request, BoardImportJobLogReason.SOURCE_TOO_MANY_REDIRECTS);

				expect(axiosInstance.request).toHaveBeenCalledTimes(requestCount);
			});
		});

		describe('when the agent rejects an address of the host', () => {
			const setup = () => {
				const { request } = setupFileRequest();
				mockFileLinkChecks(true);
				axiosInstance.request.mockRejectedValueOnce(
					new AxiosError('DNS lookup 10.0.0.1(family:4, host:files.source.example) is not allowed.')
				);

				return { request };
			};

			it('should reject the request', async () => {
				const { request } = setup();

				await expectFileRejected(request, BoardImportJobLogReason.SOURCE_LINK_REJECTED);
			});
		});

		describe('when the request fails with a network error', () => {
			const setup = () => {
				const { request } = setupFileRequest();
				mockFileLinkChecks(true);
				axiosInstance.request.mockRejectedValueOnce(new AxiosError(`connect ECONNREFUSED ${request.url}`));

				return { request };
			};

			it('should throw an error that permits a new attempt and does not contain the URL', async () => {
				const { request } = setup();

				const error = await service.requestFile(request).catch((e: unknown) => e);

				expect(error).toBeInstanceOf(Error);
				expect(error).not.toBeInstanceOf(BoardImportJobRejectedError);
				expect(error).not.toHaveProperty('message', expect.stringContaining(request.url));
			});
		});

		describe('when the signal is aborted', () => {
			it('should send no request', async () => {
				const abortController = new AbortController();
				abortController.abort();
				const { request } = setupFileRequest({ signal: abortController.signal });

				await expect(service.requestFile(request)).rejects.toThrow();

				expect(axiosInstance.request).not.toHaveBeenCalled();
			});
		});
	});

	describe('requestFileWithSize', () => {
		const setupFileRequest = (contentLength?: string) => {
			const request: BoardImportSourceFileRequest = {
				url: 'https://files.source.example/attachments/1?signature=abc',
				sourceType: 'test-source',
				signal: new AbortController().signal,
				maxSizeInBytes: Number.MAX_SAFE_INTEGER,
			};
			const content = 'file content';
			const data = Readable.from(['file ', 'content']);
			const headers = contentLength === undefined ? {} : { 'content-length': contentLength };
			sourceService.findHostEntry.mockImplementationOnce(getExactHostEntry);
			axiosInstance.request.mockResolvedValueOnce(axiosResponseFactory.build({ status: 200, data, headers }));

			return { request, content };
		};

		describe('when the source names the size of the file', () => {
			it('should return the size and a stream with the content of the file', async () => {
				const { request, content } = setupFileRequest('12');

				const result = await service.requestFileWithSize(request);

				expect(result.sizeInBytes).toBe(content.length);
				await expect(text(result.data)).resolves.toEqual(content);
			});
		});

		describe('when the source names no size', () => {
			it('should return no size and a stream with the content of the file', async () => {
				const { request, content } = setupFileRequest();

				const result = await service.requestFileWithSize(request);

				expect(result.sizeInBytes).toBeUndefined();
				await expect(text(result.data)).resolves.toEqual(content);
			});
		});

		describe('when the file is smaller than the size that the source names', () => {
			it('should end the stream with an error', async () => {
				const { request } = setupFileRequest('13');

				const result = await service.requestFileWithSize(request);

				await expect(text(result.data)).rejects.toThrow('differs from the size that the source names');
			});
		});

		describe('when the file is larger than the size that the source names', () => {
			it('should end the stream with an error', async () => {
				const { request } = setupFileRequest('5');

				const result = await service.requestFileWithSize(request);

				await expect(text(result.data)).rejects.toThrow('differs from the size that the source names');
			});
		});
	});
});

describe(`${BoardImportSourceHttpClientService.name} with real requests`, () => {
	let module: TestingModule;
	let service: BoardImportSourceHttpClientService;
	let sourceService: DeepMocked<BoardImportSourceService>;
	let config: BoardImportSourceRequestConfig;
	let server: Server;
	let serverUrl: string;

	const largeBody = 'a'.repeat(100000);

	beforeAll(async () => {
		module = await Test.createTestingModule({
			providers: [
				BoardImportSourceHttpClientService,
				{ provide: HttpService, useValue: new HttpService() },
				{ provide: BoardImportSourceService, useValue: createMock<BoardImportSourceService>() },
				{ provide: BOARD_IMPORT_SOURCE_REQUEST_CONFIG_TOKEN, useValue: new BoardImportSourceRequestConfig() },
			],
		}).compile();

		service = module.get(BoardImportSourceHttpClientService);
		sourceService = module.get(BoardImportSourceService);
		config = module.get(BOARD_IMPORT_SOURCE_REQUEST_CONFIG_TOKEN);

		server = createServer((request, response) => {
			if (request.url === '/redirect') {
				response.writeHead(302, { location: '/final' }).end();
			} else if (request.url === '/slow') {
				response.writeHead(200);
				const interval = setInterval(() => response.write('a'), 100);
				response.on('close', () => clearInterval(interval));
			} else if (request.url === '/slow-page') {
				response.writeHead(200, { 'content-type': 'text/html' });
				const interval = setInterval(() => response.write('a'), 100);
				response.on('close', () => clearInterval(interval));
			} else if (request.url === '/stall') {
				response.writeHead(200);
				response.write('start');
			} else if (request.url === '/large') {
				response.writeHead(200, { 'content-length': largeBody.length }).end(largeBody);
			} else if (request.url === '/large-compressed') {
				const compressedBody = gzipSync(largeBody);
				response
					.writeHead(200, { 'content-length': compressedBody.length, 'content-encoding': 'gzip' })
					.end(compressedBody);
			} else if (request.url === '/large-without-size') {
				response.writeHead(200);
				response.write(largeBody);
				response.end();
			} else {
				response.writeHead(200).end(`${request.method ?? ''} ${request.url ?? ''}`);
			}
		});
		await new Promise<void>((resolve) => {
			server.listen(0, '127.0.0.1', resolve);
		});
		const address = server.address();
		const port = typeof address === 'object' && address !== null ? address.port : 0;
		serverUrl = `http://127.0.0.1:${port}`;
	});

	afterAll(async () => {
		await new Promise((resolve) => {
			server.close(resolve);
		});
		await module.close();
	});

	afterEach(() => {
		jest.resetAllMocks();
		config.maxResponseSizeInBytes = new BoardImportSourceRequestConfig().maxResponseSizeInBytes;
		config.requestTimeoutInSeconds = new BoardImportSourceRequestConfig().requestTimeoutInSeconds;
	});

	const setupRequest = (url: string, linkCheckCount = 1) => {
		const request: BoardImportSourceRequest = {
			method: 'POST',
			url,
			body: '{}',
			sourceType: 'test-source',
			signal: new AbortController().signal,
		};
		for (let i = 0; i < linkCheckCount; i += 1) {
			sourceService.findHostEntry.mockImplementationOnce(getExactHostEntry);
		}

		return { request };
	};

	describe('when the host of an https URL resolves to an address that is not public', () => {
		const setup = () => {
			const { request } = setupRequest('https://localhost/graphql');

			return { request };
		};

		it('should reject the request', async () => {
			const { request } = setup();

			const error = await service.request(request).catch((e: unknown) => e);

			expect(error).toBeInstanceOf(BoardImportJobRejectedError);
			expect(error).toHaveProperty('reason', BoardImportJobLogReason.SOURCE_LINK_REJECTED);
		});
	});

	describe('when the answer is larger than the limit', () => {
		const setup = () => {
			const { request } = setupRequest(`${serverUrl}/large`);
			config.maxResponseSizeInBytes = 1000;

			return { request };
		};

		it('should reject the request', async () => {
			const { request } = setup();

			const error = await service.request(request).catch((e: unknown) => e);

			expect(error).toBeInstanceOf(BoardImportJobRejectedError);
			expect(error).toHaveProperty('reason', BoardImportJobLogReason.SOURCE_RESPONSE_TOO_LARGE);
		});
	});

	describe('when the server sends the answer slowly and without end', () => {
		const setup = () => {
			const { request } = setupRequest(`${serverUrl}/slow`);
			config.requestTimeoutInSeconds = 1;

			return { request };
		};

		it('should stop the request at the time limit with an error that permits a new attempt', async () => {
			const { request } = setup();

			const error = await service.request(request).catch((e: unknown) => e);

			expect(error).toBeInstanceOf(Error);
			expect(error).not.toBeInstanceOf(BoardImportJobRejectedError);
		});
	});

	describe('when the server redirects', () => {
		const setup = () => {
			const { request } = setupRequest(`${serverUrl}/redirect`, 2);
			const targetUrl = `${serverUrl}/final`;
			const expectedResult = { status: 200, body: 'GET /final', url: targetUrl };

			return { request, targetUrl, expectedResult };
		};

		it('should follow the redirect itself and return the answer of the target', async () => {
			const { request, targetUrl, expectedResult } = setup();

			const result = await service.request(request);

			expect(result).toEqual(expectedResult);
			expect(sourceService.findHostEntry).toHaveBeenLastCalledWith(targetUrl, request.sourceType, 'boardHosts');
		});
	});

	const setupFileRequest = (path: string, linkCheckCount = 1, maxSizeInBytes = Number.MAX_SAFE_INTEGER) => {
		const abortController = new AbortController();
		const request: BoardImportSourceFileRequest = {
			url: `${serverUrl}${path}`,
			sourceType: 'test-source',
			signal: abortController.signal,
			maxSizeInBytes,
		};
		for (let i = 0; i < linkCheckCount; i += 1) {
			sourceService.findHostEntry.mockImplementationOnce(getExactHostEntry);
		}

		return { request, abortController };
	};

	describe('when the source names the size of a file', () => {
		it('should return the size and the content of the file', async () => {
			const { request } = setupFileRequest('/large');

			const result = await service.requestFileWithSize(request);

			expect(result.sizeInBytes).toBe(largeBody.length);
			await expect(text(result.data)).resolves.toEqual(largeBody);
		});
	});

	describe('when the source compresses a file and names the compressed size', () => {
		it('should end the stream of the file with an error', async () => {
			const { request } = setupFileRequest('/large-compressed');

			const result = await service.requestFileWithSize(request);

			await expect(text(result.data)).rejects.toThrow('differs from the size that the source names');
		});
	});

	describe('when a file is larger than the limit for an answer', () => {
		const setup = () => {
			const { request } = setupFileRequest('/large');
			config.maxResponseSizeInBytes = 1000;

			return { request };
		};

		it('should return the complete file as a stream', async () => {
			const { request } = setup();

			const result = await service.requestFile(request);

			await expect(text(result)).resolves.toEqual(largeBody);
		});
	});

	describe('when the source names a file size above the size limit of the request', () => {
		const setup = () => {
			const { request } = setupFileRequest('/large', 1, largeBody.length - 1);

			return { request };
		};

		it('should reject with an error for a file that is too large', async () => {
			const { request } = setup();

			await expect(service.requestFile(request)).rejects.toBeInstanceOf(BoardImportSourceFileTooLargeError);
		});
	});

	describe('when a file has the size of the size limit of the request', () => {
		const setup = () => {
			const { request } = setupFileRequest('/large', 1, largeBody.length);

			return { request };
		};

		it('should return the complete file as a stream', async () => {
			const { request } = setup();

			const result = await service.requestFile(request);

			await expect(text(result)).resolves.toEqual(largeBody);
		});
	});

	describe('when the source names no size and sends more data than the size limit of the request', () => {
		const setup = () => {
			const { request } = setupFileRequest('/large-without-size', 1, largeBody.length - 1);

			return { request };
		};

		it('should end the stream with an error for a file that is too large', async () => {
			const { request } = setup();

			const result = await service.requestFile(request);

			await expect(text(result)).rejects.toBeInstanceOf(BoardImportSourceFileTooLargeError);
		});
	});

	describe('when the server redirects a file request', () => {
		const setup = () => {
			const { request } = setupFileRequest('/redirect', 2);
			const targetUrl = `${serverUrl}/final`;

			return { request, targetUrl };
		};

		it('should follow the redirect itself and return the file of the target', async () => {
			const { request, targetUrl } = setup();

			const result = await service.requestFile(request);

			await expect(text(result)).resolves.toEqual('GET /final');
			expect(sourceService.findHostEntry).toHaveBeenLastCalledWith(targetUrl, request.sourceType, 'fileHosts');
		});
	});

	describe('when the server sends a file slowly but without a stop', () => {
		const setup = () => {
			const { request, abortController } = setupFileRequest('/slow');
			config.requestTimeoutInSeconds = 1;

			return { request, abortController };
		};

		it('should not stop the file at the time limit for the start of the answer', async () => {
			const { request, abortController } = setup();

			const result = await service.requestFile(request);
			let size = 0;
			result.on('data', (chunk: Buffer) => {
				size += chunk.length;
			});
			await new Promise((resolve) => {
				setTimeout(resolve, 1500);
			});
			const isOpen = !result.destroyed;
			abortController.abort();

			expect(isOpen).toBe(true);
			expect(size).toBeGreaterThan(10);
		});
	});

	describe('when the server sends a page slowly and without end', () => {
		const setup = () => {
			const { request } = setupFileRequest('/slow-page');
			const pageRequest: BoardImportSourceFilePageRequest = { ...request, maxSizeInBytes: 100000 };
			config.requestTimeoutInSeconds = 1;

			return { pageRequest };
		};

		it('should stop the page at the time limit with an error that permits a new attempt', async () => {
			const { pageRequest } = setup();

			const error = await service.requestFilePage(pageRequest).catch((e: unknown) => e);

			expect(error).toBeInstanceOf(Error);
			expect(error).not.toBeInstanceOf(BoardImportJobRejectedError);
		});
	});

	describe('when the server stops to send the file', () => {
		const setup = () => {
			const { request } = setupFileRequest('/stall');
			config.requestTimeoutInSeconds = 1;

			return { request };
		};

		it('should end the stream with an error that permits a new attempt', async () => {
			const { request } = setup();

			const result = await service.requestFile(request);
			const error = await text(result).catch((e: unknown) => e);

			expect(error).toBeInstanceOf(Error);
			expect(error).not.toBeInstanceOf(BoardImportJobRejectedError);
		});
	});

	describe('when the signal aborts while the file is read', () => {
		const setup = () => {
			const { request, abortController } = setupFileRequest('/slow');

			return { request, abortController };
		};

		it('should end the stream with an abort error', async () => {
			const { request, abortController } = setup();

			const result = await service.requestFile(request);
			const content = text(result);
			abortController.abort();

			await expect(content).rejects.toMatchObject({ name: 'AbortError' });
		});
	});
});
