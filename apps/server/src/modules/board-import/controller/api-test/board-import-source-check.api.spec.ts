import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { ConfigurationModule } from '@infra/configuration';
import { JwtWhitelistAdapter } from '@infra/jwt-whitelist';
import { createLogFormat } from '@infra/logger/log-format';
import { RuntimeConfigService } from '@infra/runtime-config';
import { RuntimeConfigEntity } from '@infra/runtime-config/repo/entity/runtime-config.entity';
import { BOARD_IMPORT_EDUMAPS_SOURCE_TYPE } from '@modules/board-import-edumaps';
import { readEdumapsFixture } from '@modules/board-import-edumaps/testing';
import { BOARD_IMPORT_TASKCARDS_SOURCE_TYPE } from '@modules/board-import-taskcards';
import { readTaskcardsFixture } from '@modules/board-import-taskcards/testing';
import { EntityManager } from '@mikro-orm/mongodb';
import { type INestApplication } from '@nestjs/common';
import { type Server, type ServerResponse } from 'node:http';
import { type NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import { type Logger as WinstonLogger } from 'winston';
import { UserAndAccountTestFactory } from '@testing/factory/user-and-account.test.factory';
import { TestApiClientBuilder } from '@testing/test-api-client-builder';
import { TEST_JWT_CONFIG_TOKEN, TestJwtModuleConfig } from '@testing/test-jwt-module.config';
import { BoardImportApiTestModule, useBoardImportApiBodyParser } from '../../board-import-api.app.module';
import {
	BOARD_IMPORT_PUBLIC_API_CONFIG_TOKEN,
	BOARD_IMPORT_SOURCE_CHECK_CONFIG_TOKEN,
	type BoardImportPublicApiConfig,
	BoardImportSourceCheckConfig,
} from '../../board-import.config';
import { BoardImportSourceCheckStatus, BoardImportSourceService } from '../../domain';
import { BoardImportSourceHttpClientService } from '../../domain/service/board-import-source-http-client.service';
import { BoardImportJobEntity } from '../../repo/entity';
import { BoardImportSourceCheckUc } from '../../uc';

const baseRouteName = 'board-import/source-check';
const taskcardsLink = 'https://www.taskcards.de/#/board/793bed21-a8ac-4a26-910e-2c3305ac6c0d';
const graphqlUrl = 'https://www.taskcards.de/graphql';

describe('Board Import Source Check Controller (API)', () => {
	let app: INestApplication;
	let jwtConfig: TestJwtModuleConfig;
	let em: EntityManager;
	let config: BoardImportPublicApiConfig;
	let checkConfig: BoardImportSourceCheckConfig;
	let runtimeConfigService: RuntimeConfigService;
	let sourceService: BoardImportSourceService;
	let sourceHttpClient: DeepMocked<BoardImportSourceHttpClientService>;
	let winstonLogger: WinstonLogger;
	let jwtWhitelistAdapter: JwtWhitelistAdapter;
	let sourceCheckUc: BoardImportSourceCheckUc;

	beforeAll(async () => {
		checkConfig = new BoardImportSourceCheckConfig();
		const module = await Test.createTestingModule({
			imports: [BoardImportApiTestModule, ConfigurationModule.register(TEST_JWT_CONFIG_TOKEN, TestJwtModuleConfig)],
		})
			.overrideProvider(BoardImportSourceHttpClientService)
			.useValue(createMock<BoardImportSourceHttpClientService>())
			.overrideProvider(BOARD_IMPORT_SOURCE_CHECK_CONFIG_TOKEN)
			.useValue(checkConfig)
			.compile();

		const expressApp = module.createNestApplication<NestExpressApplication>();
		useBoardImportApiBodyParser(expressApp);
		app = expressApp;
		await app.init();
		jwtConfig = module.get(TEST_JWT_CONFIG_TOKEN);
		em = module.get(EntityManager);
		config = module.get(BOARD_IMPORT_PUBLIC_API_CONFIG_TOKEN);
		runtimeConfigService = module.get(RuntimeConfigService);
		sourceService = module.get(BoardImportSourceService);
		sourceHttpClient = module.get(BoardImportSourceHttpClientService);
		winstonLogger = module.get(WINSTON_MODULE_PROVIDER);
		jwtWhitelistAdapter = module.get(JwtWhitelistAdapter);
		sourceCheckUc = module.get(BoardImportSourceCheckUc);
	});

	beforeEach(() => {
		config.featureBoardImportEnabled = true;
		checkConfig.maxChecksPerUser = 1000;
		checkConfig.maxParallelChecksPerUser = 2;
	});

	afterEach(async () => {
		jest.restoreAllMocks();
		sourceHttpClient.request.mockReset();
		await em.nativeDelete(RuntimeConfigEntity, {});
	});

	afterAll(async () => {
		await app.close();
	});

	const setupLoggedInClient = async () => {
		const { teacherUser, teacherAccount } = UserAndAccountTestFactory.buildTeacher();
		const loggedInClient = await new TestApiClientBuilder(app, baseRouteName)
			.withJwt(teacherUser, jwtConfig)
			.build(teacherAccount);

		return { loggedInClient };
	};

	const mockBoard = (boardFixture: string): void => {
		sourceHttpClient.request
			.mockResolvedValueOnce({ status: 200, body: readTaskcardsFixture('create-visitor.json'), url: graphqlUrl })
			.mockResolvedValueOnce({ status: 200, body: readTaskcardsFixture(boardFixture), url: graphqlUrl });
	};

	const spyOnLog = (): jest.SpyInstance[] =>
		(['error', 'warning', 'notice', 'info', 'debug'] as const).map((level) => jest.spyOn(winstonLogger, level));

	const renderLog = (spies: jest.SpyInstance[]): string => {
		const format = createLogFormat();
		const lines = spies.flatMap((spy) =>
			(spy.mock.calls as [Record<string, unknown>][]).map(([entry]) => {
				const result = format.transform({ level: 'info', message: '', ...entry }) as unknown as Record<symbol, unknown>;

				return String(result[Symbol.for('message')]);
			})
		);

		return lines.join('\n');
	};

	const setSourceSwitch = async (sourceType: string, isEnabled: boolean) => {
		const switchKey = sourceService.getSwitchKey(sourceType);
		const value = await runtimeConfigService.getByKey(switchKey);
		value.setValue(isEnabled);
		await runtimeConfigService.save(value);
		em.clear();
	};

	describe('when the user is not authenticated', () => {
		it('should return status 401', async () => {
			const response = await new TestApiClientBuilder(app, baseRouteName).build().post('', { link: taskcardsLink });

			expect(response.status).toEqual(401);
		});
	});

	describe('when the feature is disabled', () => {
		const setup = async () => {
			const { loggedInClient } = await setupLoggedInClient();
			config.featureBoardImportEnabled = false;

			return { loggedInClient };
		};

		it('should return status 403', async () => {
			const { loggedInClient } = await setup();

			const response = await loggedInClient.post('', { link: taskcardsLink });

			expect(response.status).toEqual(403);
			expect(sourceHttpClient.request).not.toHaveBeenCalled();
		});
	});

	describe('when the link is the link of a readable TaskCards board', () => {
		const setup = async () => {
			const { loggedInClient } = await setupLoggedInClient();
			mockBoard('board-pinboard.json');
			const fixture = (
				JSON.parse(readTaskcardsFixture('board-pinboard.json')) as {
					data: { board: { name: string; lists: unknown[]; cards: unknown[] } };
				}
			).data.board;
			const expected = {
				sourceType: BOARD_IMPORT_TASKCARDS_SOURCE_TYPE,
				status: BoardImportSourceCheckStatus.READABLE,
				board: { title: fixture.name, sectionCount: fixture.lists.length, cardCount: fixture.cards.length },
			};

			return { loggedInClient, expected };
		};

		it('should return status 200 with the summary of the board', async () => {
			const { loggedInClient, expected } = await setup();

			const response = await loggedInClient.post('', { link: taskcardsLink });

			expect(response.status).toEqual(200);
			expect(response.body).toEqual(expected);
		});

		it('should return only the source type, the status and the summary', async () => {
			const { loggedInClient } = await setup();

			const response = await loggedInClient.post('', { link: taskcardsLink });

			const body = response.body as { board: Record<string, unknown> };
			expect(Object.keys(body).sort()).toEqual(['board', 'sourceType', 'status']);
			expect(Object.keys(body.board).sort()).toEqual(['cardCount', 'sectionCount', 'title']);
		});

		it('should send only the requests of a summary', async () => {
			const { loggedInClient } = await setup();

			await loggedInClient.post('', { link: taskcardsLink });

			const queries = sourceHttpClient.request.mock.calls.map(([request]) => request.body ?? '');
			expect(queries.length).toBeGreaterThan(0);
			queries.forEach((query) => expect(query).not.toContain('description'));
		});

		it('should create no import job', async () => {
			const { loggedInClient } = await setup();

			await loggedInClient.post('', { link: taskcardsLink });

			const jobCount = await em.count(BoardImportJobEntity);
			expect(jobCount).toEqual(0);
		});
	});

	describe('when the link has no board id', () => {
		const setup = async () => {
			const { loggedInClient } = await setupLoggedInClient();

			return { loggedInClient };
		};

		it('should return the status LINK_NOT_A_BOARD without a request to the source', async () => {
			const { loggedInClient } = await setup();

			const response = await loggedInClient.post('', { link: 'https://www.taskcards.de/#/home' });

			expect(response.status).toEqual(200);
			expect(response.body).toEqual({
				sourceType: BOARD_IMPORT_TASKCARDS_SOURCE_TYPE,
				status: BoardImportSourceCheckStatus.LINK_NOT_A_BOARD,
			});
			expect(sourceHttpClient.request).not.toHaveBeenCalled();
		});
	});

	describe('when the board is not shared', () => {
		const setup = async () => {
			const { loggedInClient } = await setupLoggedInClient();
			mockBoard('board-not-readable.json');

			return { loggedInClient };
		};

		it('should return the status BOARD_NOT_SHARED', async () => {
			const { loggedInClient } = await setup();

			const response = await loggedInClient.post('', { link: taskcardsLink });

			expect(response.status).toEqual(200);
			expect(response.body).toEqual({
				sourceType: BOARD_IMPORT_TASKCARDS_SOURCE_TYPE,
				status: BoardImportSourceCheckStatus.BOARD_NOT_SHARED,
			});
		});
	});

	describe('when the link is a link of Edumaps', () => {
		const setup = async () => {
			const { loggedInClient } = await setupLoggedInClient();

			return { loggedInClient };
		};

		it('should return the status FILE_REQUIRED without a request to the source', async () => {
			const { loggedInClient } = await setup();

			const response = await loggedInClient.post('', { link: 'https://www.edumaps.de/m/abc' });

			expect(response.status).toEqual(200);
			expect(response.body).toEqual({
				sourceType: BOARD_IMPORT_EDUMAPS_SOURCE_TYPE,
				status: BoardImportSourceCheckStatus.FILE_REQUIRED,
			});
			expect(sourceHttpClient.request).not.toHaveBeenCalled();
		});
	});

	describe('when the link is a link of Edumaps and Edumaps is switched off', () => {
		const setup = async () => {
			const { loggedInClient } = await setupLoggedInClient();
			await setSourceSwitch(BOARD_IMPORT_EDUMAPS_SOURCE_TYPE, false);

			return { loggedInClient };
		};

		it('should return status 403 with the type of the error', async () => {
			const { loggedInClient } = await setup();

			const response = await loggedInClient.post('', { link: 'https://www.edumaps.de/m/abc' });

			expect(response.status).toEqual(403);
			expect(response.body).toEqual(expect.objectContaining({ type: 'BOARD_IMPORT_SOURCE_DISABLED' }));
		});
	});

	describe('when the content is the export file of Edumaps', () => {
		const setup = async () => {
			const { loggedInClient } = await setupLoggedInClient();
			const content = readEdumapsFixture('export-pinboard.json');
			const fixture = JSON.parse(content) as {
				mapdata: { title: string };
				paths: { boxes: unknown[] }[];
			};
			const body = { sourceType: BOARD_IMPORT_EDUMAPS_SOURCE_TYPE, content };
			const expected = {
				sourceType: BOARD_IMPORT_EDUMAPS_SOURCE_TYPE,
				status: BoardImportSourceCheckStatus.READABLE,
				board: {
					title: fixture.mapdata.title,
					sectionCount: fixture.paths.length,
					cardCount: fixture.paths.reduce((count, path) => count + path.boxes.length, 0),
				},
			};

			return { loggedInClient, body, expected };
		};

		it('should return the status READABLE without a request to the source', async () => {
			const { loggedInClient, body, expected } = await setup();

			const response = await loggedInClient.post('', body);

			expect(response.status).toEqual(200);
			expect(response.body).toEqual(expected);
			expect(sourceHttpClient.request).not.toHaveBeenCalled();
		});
	});

	describe('when the content is no JSON', () => {
		const setup = async () => {
			const { loggedInClient } = await setupLoggedInClient();
			const body = { sourceType: BOARD_IMPORT_EDUMAPS_SOURCE_TYPE, content: 'secret text of a file' };
			const logSpies = spyOnLog();

			return { loggedInClient, body, logSpies };
		};

		it('should return status 400 with the type of the error', async () => {
			const { loggedInClient, body, logSpies } = await setup();

			const response = await loggedInClient.post('', body);

			expect(response.status).toEqual(400);
			expect(response.body).toEqual(expect.objectContaining({ type: 'BOARD_IMPORT_EDUMAPS_FILE_NOT_JSON' }));
			expect(response.text).not.toContain(body.content);
			expect(renderLog(logSpies)).not.toContain(body.content);
		});
	});

	describe('when the link points to an unknown host', () => {
		const setup = async () => {
			const { loggedInClient } = await setupLoggedInClient();

			return { loggedInClient };
		};

		it('should return status 400 with the type of the error', async () => {
			const { loggedInClient } = await setup();

			const response = await loggedInClient.post('', { link: 'https://example.com/board' });

			expect(response.status).toEqual(400);
			expect(response.body).toEqual(expect.objectContaining({ type: 'BOARD_IMPORT_SOURCE_UNKNOWN' }));
		});
	});

	describe('when the source is switched off', () => {
		const setup = async () => {
			const { loggedInClient } = await setupLoggedInClient();
			await setSourceSwitch(BOARD_IMPORT_TASKCARDS_SOURCE_TYPE, false);

			return { loggedInClient };
		};

		it('should return status 403 with the type of the error', async () => {
			const { loggedInClient } = await setup();

			const response = await loggedInClient.post('', { link: taskcardsLink });

			expect(response.status).toEqual(403);
			expect(response.body).toEqual(expect.objectContaining({ type: 'BOARD_IMPORT_SOURCE_DISABLED' }));
			expect(sourceHttpClient.request).not.toHaveBeenCalled();
		});
	});

	describe('when the body has a link and a content', () => {
		const setup = async () => {
			const { loggedInClient } = await setupLoggedInClient();
			const body = {
				link: taskcardsLink,
				sourceType: BOARD_IMPORT_EDUMAPS_SOURCE_TYPE,
				content: readEdumapsFixture('export-pinboard.json'),
			};

			return { loggedInClient, body };
		};

		it('should return status 400', async () => {
			const { loggedInClient, body } = await setup();

			const response = await loggedInClient.post('', body);

			expect(response.status).toEqual(400);
		});
	});

	describe('when the body has no link and no content', () => {
		it('should return status 400', async () => {
			const { loggedInClient } = await setupLoggedInClient();

			const response = await loggedInClient.post('', {});

			expect(response.status).toEqual(400);
		});
	});

	describe('when the link fails the validation', () => {
		const setup = async () => {
			const { loggedInClient } = await setupLoggedInClient();
			const link = 'http://www.taskcards.de/secret-board-link';
			const logSpies = spyOnLog();

			return { loggedInClient, link, logSpies };
		};

		it('should return status 400 without the link in the response and in the log', async () => {
			const { loggedInClient, link, logSpies } = await setup();

			const response = await loggedInClient.post('', { link });

			expect(response.status).toEqual(400);
			expect(response.body).toEqual(expect.objectContaining({ type: 'API_VALIDATION_ERROR' }));
			expect(response.text).not.toContain(link);
			expect(renderLog(logSpies)).not.toContain(link);
		});
	});

	describe('when the link contains a token and the reader fails', () => {
		const setup = async () => {
			const { loggedInClient } = await setupLoggedInClient();
			const token = 'secrettoken1234';
			const link = `${taskcardsLink}?token=${token}`;
			sourceHttpClient.request.mockRejectedValue(new Error('the source is not reachable'));
			const logSpies = spyOnLog();

			return { loggedInClient, link, token, logSpies };
		};

		it('should return the status NOT_CHECKED without the token in the response and in the log', async () => {
			const { loggedInClient, link, token, logSpies } = await setup();

			const response = await loggedInClient.post('', { link });

			expect(response.status).toEqual(200);
			expect(response.body).toEqual({
				sourceType: BOARD_IMPORT_TASKCARDS_SOURCE_TYPE,
				status: BoardImportSourceCheckStatus.NOT_CHECKED,
			});
			expect(response.text).not.toContain(token);
			const loggedCalls = logSpies.reduce((count, spy) => count + spy.mock.calls.length, 0);
			expect(loggedCalls).toBeGreaterThan(0);
			expect(renderLog(logSpies)).not.toContain(token);
		});
	});

	describe('when the user made more checks than the limit', () => {
		const setup = async () => {
			const { loggedInClient } = await setupLoggedInClient();
			checkConfig.maxChecksPerUser = 1;
			mockBoard('board-pinboard.json');
			await loggedInClient.post('', { link: taskcardsLink });

			return { loggedInClient };
		};

		it('should return status 429 with the type of the error', async () => {
			const { loggedInClient } = await setup();

			const response = await loggedInClient.post('', { link: taskcardsLink });

			expect(response.status).toEqual(429);
			expect(response.body).toEqual(expect.objectContaining({ type: 'BOARD_IMPORT_SOURCE_CHECK_LIMIT_REACHED' }));
		});
	});

	describe('when the maximum number of checks of the user run', () => {
		const setup = async () => {
			const { loggedInClient } = await setupLoggedInClient();
			const { loggedInClient: otherLoggedInClient } = await setupLoggedInClient();
			checkConfig.maxParallelChecksPerUser = 1;
			let answerSource: () => void = () => undefined;
			let markSourceRequested: () => void = () => undefined;
			const sourceRequested = new Promise<void>((resolve) => {
				markSourceRequested = resolve;
			});
			sourceHttpClient.request.mockImplementationOnce(async () => {
				markSourceRequested();
				await new Promise<void>((resolve) => {
					answerSource = resolve;
				});

				return { status: 200, body: readTaskcardsFixture('create-visitor.json'), url: graphqlUrl };
			});
			const runningCheck = loggedInClient.post('', { link: taskcardsLink }).then((response) => response);
			await sourceRequested;

			const endRunningCheck = async (): Promise<number> => {
				sourceHttpClient.request.mockResolvedValueOnce({
					status: 200,
					body: readTaskcardsFixture('board-pinboard.json'),
					url: graphqlUrl,
				});
				answerSource();
				const response = await runningCheck;

				return response.status;
			};

			return { loggedInClient, otherLoggedInClient, endRunningCheck };
		};

		it('should return status 429 with the type of the error for the next check', async () => {
			const { loggedInClient, endRunningCheck } = await setup();

			const response = await loggedInClient.post('', { link: taskcardsLink });
			await endRunningCheck();

			expect(response.status).toEqual(429);
			expect(response.body).toEqual(expect.objectContaining({ type: 'BOARD_IMPORT_SOURCE_CHECK_LIMIT_REACHED' }));
		});

		it('should check the source for another user', async () => {
			const { otherLoggedInClient, endRunningCheck } = await setup();
			mockBoard('board-pinboard.json');

			const response = await otherLoggedInClient.post('', { link: taskcardsLink });
			await endRunningCheck();

			expect(response.status).toEqual(200);
			expect(response.body).toEqual(expect.objectContaining({ status: BoardImportSourceCheckStatus.READABLE }));
		});

		it('should check a source again for the user when the running check ended', async () => {
			const { loggedInClient, endRunningCheck } = await setup();
			const runningCheckStatus = await endRunningCheck();
			mockBoard('board-pinboard.json');

			const response = await loggedInClient.post('', { link: taskcardsLink });

			expect(runningCheckStatus).toEqual(200);
			expect(response.status).toEqual(200);
		});
	});

	describe('when the client stops the request of a running check', () => {
		const setup = async () => {
			const { loggedInClient } = await setupLoggedInClient();
			checkConfig.maxParallelChecksPerUser = 1;
			let markCheckStopped: () => void = () => undefined;
			const checkStopped = new Promise<void>((resolve) => {
				markCheckStopped = resolve;
			});
			sourceHttpClient.request.mockImplementationOnce(async (request) => {
				stoppedRequest.abort();
				await new Promise<void>((resolve) => {
					request.signal.addEventListener('abort', () => resolve());
				});
				// The check ends in a later task than the abort of its signal.
				setImmediate(markCheckStopped);

				throw new Error('aborted');
			});
			const stoppedRequest = loggedInClient.post('', { link: taskcardsLink });
			stoppedRequest.catch(() => undefined);
			await checkStopped;
			mockBoard('board-pinboard.json');

			return { loggedInClient };
		};

		it('should stop the check and check a source again for the user', async () => {
			const { loggedInClient } = await setup();

			const response = await loggedInClient.post('', { link: taskcardsLink });

			expect(response.status).toEqual(200);
			expect(response.body).toEqual(expect.objectContaining({ status: BoardImportSourceCheckStatus.READABLE }));
		});
	});

	describe('when the client stops the request before the handler of the check', () => {
		const setup = async () => {
			const { loggedInClient } = await setupLoggedInClient();
			let markInGuard: () => void = () => undefined;
			const inGuard = new Promise<void>((resolve) => {
				markInGuard = resolve;
			});
			let leaveGuard: () => void = () => undefined;
			const guardLeft = new Promise<void>((resolve) => {
				leaveGuard = resolve;
			});
			jest.spyOn(jwtWhitelistAdapter, 'isWhitelisted').mockImplementationOnce(async () => {
				markInGuard();
				await guardLeft;
			});
			const responseClosed = new Promise<void>((resolve) => {
				(app.getHttpServer() as Server).once('request', (_request, response: ServerResponse) => {
					response.once('close', () => resolve());
				});
			});
			const checkSource = sourceCheckUc.checkSource.bind(sourceCheckUc);
			const checkResult = new Promise<unknown>((resolve) => {
				jest.spyOn(sourceCheckUc, 'checkSource').mockImplementationOnce(async (...args) => {
					const result = await checkSource(...args);
					resolve(result);

					return result;
				});
			});

			const stopRequestInGuard = async (): Promise<void> => {
				const stoppedRequest = loggedInClient.post('', { link: taskcardsLink });
				stoppedRequest.catch(() => undefined);
				await inGuard;
				stoppedRequest.abort();
				await responseClosed;
				leaveGuard();
			};

			return { stopRequestInGuard, checkResult };
		};

		it('should stop the check without a request to the source', async () => {
			const { stopRequestInGuard, checkResult } = await setup();

			await stopRequestInGuard();
			const result = await checkResult;

			expect(result).toEqual({
				sourceType: BOARD_IMPORT_TASKCARDS_SOURCE_TYPE,
				status: BoardImportSourceCheckStatus.NOT_CHECKED,
			});
			expect(sourceHttpClient.request).not.toHaveBeenCalled();
		});
	});

	describe('when the user made more checks of a file than the limit', () => {
		const setup = async () => {
			const { loggedInClient } = await setupLoggedInClient();
			checkConfig.maxChecksPerUser = 1;
			const body = {
				sourceType: BOARD_IMPORT_EDUMAPS_SOURCE_TYPE,
				content: readEdumapsFixture('export-pinboard.json'),
			};
			await loggedInClient.post('', body);

			return { loggedInClient, body };
		};

		it('should return status 429 with the type of the error', async () => {
			const { loggedInClient, body } = await setup();

			const response = await loggedInClient.post('', body);

			expect(response.status).toEqual(429);
			expect(response.body).toEqual(expect.objectContaining({ type: 'BOARD_IMPORT_SOURCE_CHECK_LIMIT_REACHED' }));
		});
	});

	describe('when the user reached the limit and the content is no JSON', () => {
		const setup = async () => {
			const { loggedInClient } = await setupLoggedInClient();
			checkConfig.maxChecksPerUser = 1;
			await loggedInClient.post('', {
				sourceType: BOARD_IMPORT_EDUMAPS_SOURCE_TYPE,
				content: readEdumapsFixture('export-pinboard.json'),
			});
			const body = { sourceType: BOARD_IMPORT_EDUMAPS_SOURCE_TYPE, content: 'no JSON' };

			return { loggedInClient, body };
		};

		it('should return status 429 without a parse of the content', async () => {
			const { loggedInClient, body } = await setup();

			const response = await loggedInClient.post('', body);

			expect(response.status).toEqual(429);
			expect(response.body).toEqual(expect.objectContaining({ type: 'BOARD_IMPORT_SOURCE_CHECK_LIMIT_REACHED' }));
		});
	});
});
