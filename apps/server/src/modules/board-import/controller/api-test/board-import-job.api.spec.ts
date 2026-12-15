import { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { JwtPayloadVo } from '@infra/auth-guard';
import {
	BoardFeature,
	type BoardResponse,
	BoardsClientAdapter,
	CardClientAdapter,
	type CardResponse,
	ColumnClientAdapter,
	type ColumnResponse,
	ContentElementType,
	FileRecordParentType,
	FilesStorageClientAdapter,
	MetaDataEntityType,
	MetaTagsClientAdapter,
} from '@infra/common-cartridge-clients';
import { ConfigurationModule } from '@infra/configuration';
import { RuntimeConfigService } from '@infra/runtime-config';
import { RuntimeConfigEntity } from '@infra/runtime-config/repo/entity/runtime-config.entity';
import {
	BOARD_IMPORT_EDUMAPS_EXPORT_MAX_SIZE_IN_BYTES,
	BOARD_IMPORT_EDUMAPS_SOURCE_TYPE,
} from '@modules/board-import-edumaps';
import { readEdumapsFixture } from '@modules/board-import-edumaps/testing';
import { BOARD_IMPORT_PADLET_SOURCE_TYPE } from '@modules/board-import-padlet';
import { BOARD_IMPORT_TASKCARDS_SOURCE_TYPE } from '@modules/board-import-taskcards';
import { readTaskcardsFixture } from '@modules/board-import-taskcards/testing';
import { EntityManager, ObjectId } from '@mikro-orm/mongodb';
import { type INestApplication } from '@nestjs/common';
import { type NestExpressApplication } from '@nestjs/platform-express';
import { Readable } from 'node:stream';
import { Test } from '@nestjs/testing';
import { UserAndAccountTestFactory } from '@testing/factory/user-and-account.test.factory';
import { TestApiClientBuilder } from '@testing/test-api-client-builder';
import { TEST_JWT_CONFIG_TOKEN, TestJwtModuleConfig } from '@testing/test-jwt-module.config';
import { BoardImportEvents } from '../../amqp';
import { BoardImportApiTestModule, useBoardImportApiBodyParser } from '../../board-import-api.app.module';
import { BoardImportWorkerTestModule } from '../../board-import-worker.app.module';
import {
	BOARD_IMPORT_CONFIG_TOKEN,
	BOARD_IMPORT_PUBLIC_API_CONFIG_TOKEN,
	BoardImportConfig,
	type BoardImportPublicApiConfig,
} from '../../board-import.config';
import {
	type BoardImportJob,
	BoardImportJobLogReason,
	BoardImportJobStatus,
	type BoardImportNote,
	BoardImportNoteType,
	type BoardImportSource,
	BoardImportSourceRegistryService,
	BoardImportSourceService,
	BoardImportTargetType,
	IntermediateElementType,
	PlannedElementType,
} from '../../domain';
import { BoardImportSourceReaderRegistryService } from '../../domain/service/board-import-source-reader-registry.service';
import { H5P_ELEMENT_KIND, PlannedCardColor } from '../../domain/type';
import { BoardImportH5pImportService } from '../../domain/service/board-import-h5p-import.service';
import { BoardImportRunnerService } from '../../domain/service/board-import-runner.service';
import { BoardImportSourceHttpClientService } from '../../domain/service/board-import-source-http-client.service';
import { BoardImportJobEntity } from '../../repo/entity';
import { type BoardImportJobResponse } from '../dto';
import { boardImportJobEntityFactory, boardImportJobFactory, boardPlanFactory } from '../../testing';

const baseRouteName = 'board-import/jobs';

const taskcardsSource: BoardImportSource = {
	type: BOARD_IMPORT_TASKCARDS_SOURCE_TYPE,
	link: 'https://www.taskcards.de/#/board/793bed21-a8ac-4a26-910e-2c3305ac6c0d',
};
const edumapsExportFixture = 'export-pinboard.json';
const getExpectedJob = (entity: BoardImportJobEntity): Record<string, string> => {
	const expectedJob = {
		id: entity.id,
		status: entity.status,
		sourceType: entity.sourceType,
		createdAt: entity.createdAt.toISOString(),
		expiresAt: entity.expiresAt.toISOString(),
		...(entity.endedAt && { endedAt: entity.endedAt.toISOString() }),
		...(entity.link && { sourceLink: entity.link }),
		...(entity.plan && { title: entity.plan.title }),
	};

	return expectedJob;
};
const buildTaskcardsJob = (): BoardImportJob => boardImportJobFactory.build({ source: taskcardsSource });

describe('Board Import Controller (API)', () => {
	let app: INestApplication;
	let jwtConfig: TestJwtModuleConfig;
	let em: EntityManager;
	let amqpConnection: AmqpConnection;
	let config: BoardImportPublicApiConfig;
	let runtimeConfigService: RuntimeConfigService;
	let sourceRegistry: BoardImportSourceRegistryService;
	let sourceService: BoardImportSourceService;

	beforeAll(async () => {
		const module = await Test.createTestingModule({
			imports: [BoardImportApiTestModule, ConfigurationModule.register(TEST_JWT_CONFIG_TOKEN, TestJwtModuleConfig)],
		}).compile();

		const expressApp = module.createNestApplication<NestExpressApplication>();
		useBoardImportApiBodyParser(expressApp);
		app = expressApp;
		await app.init();
		jwtConfig = module.get(TEST_JWT_CONFIG_TOKEN);
		em = module.get(EntityManager);
		amqpConnection = module.get(AmqpConnection);
		config = module.get(BOARD_IMPORT_PUBLIC_API_CONFIG_TOKEN);
		runtimeConfigService = module.get(RuntimeConfigService);
		sourceRegistry = module.get(BoardImportSourceRegistryService);
		sourceService = module.get(BoardImportSourceService);
		await amqpConnection.channel.purgeQueue(BoardImportEvents.IMPORT_JOB);
	});

	beforeEach(() => {
		config.featureBoardImportEnabled = true;
	});

	afterEach(async () => {
		await amqpConnection.channel.purgeQueue(BoardImportEvents.IMPORT_JOB);
		await em.nativeDelete(RuntimeConfigEntity, {});
	});

	afterAll(async () => {
		await app.close();
	});

	const setSourceSwitch = async (sourceType: string, isEnabled: boolean) => {
		const switchKey = sourceService.getSwitchKey(sourceType);
		const value = await runtimeConfigService.getByKey(switchKey);
		value.setValue(isEnabled);
		await runtimeConfigService.save(value);
		em.clear();
	};

	const setupLoggedInClient = async () => {
		const { teacherUser, teacherAccount } = UserAndAccountTestFactory.buildTeacher();
		const loggedInClient = await new TestApiClientBuilder(app, baseRouteName)
			.withJwt(teacherUser, jwtConfig)
			.build(teacherAccount);

		return { loggedInClient, teacherUser };
	};

	describe('when the app is created', () => {
		it.each([
			['TaskCards', BOARD_IMPORT_TASKCARDS_SOURCE_TYPE],
			['Edumaps', BOARD_IMPORT_EDUMAPS_SOURCE_TYPE],
			['Padlet', BOARD_IMPORT_PADLET_SOURCE_TYPE],
		])('should contain the reader of %s', (_name, sourceType) => {
			const reader = app.get(BoardImportSourceReaderRegistryService).findByType(sourceType);

			expect(reader).toBeDefined();
		});
	});

	describe('[POST] board-import/jobs', () => {
		describe('when the user is not authenticated', () => {
			const setup = () => {
				const { source, target } = buildTaskcardsJob();
				const { link } = source;
				const body = { link, targetType: target.type, targetId: target.id };

				return { body };
			};

			it('should return status 401', async () => {
				const { body } = setup();

				const response = await new TestApiClientBuilder(app, baseRouteName).build().post('', body);

				expect(response.status).toEqual(401);
			});
		});

		describe('when the feature is disabled', () => {
			const setup = async () => {
				const { loggedInClient } = await setupLoggedInClient();
				const { source, target } = buildTaskcardsJob();
				const { link } = source;
				const body = { link, targetType: target.type, targetId: target.id };
				const jobCount = 0;
				config.featureBoardImportEnabled = false;

				return { loggedInClient, link, body, jobCount };
			};

			it('should return status 403', async () => {
				const { loggedInClient, body } = await setup();

				const response = await loggedInClient.post('', body);

				expect(response.status).toEqual(403);
			});

			it('should not store a job', async () => {
				const { loggedInClient, link, body, jobCount } = await setup();

				await loggedInClient.post('', body);

				const count = await em.count(BoardImportJobEntity, { link });
				expect(count).toEqual(jobCount);
			});
		});

		describe('when the link is a TaskCards link and no value of the switch is stored', () => {
			const setup = async () => {
				const { loggedInClient, teacherUser } = await setupLoggedInClient();
				const { source, target } = buildTaskcardsJob();
				const { link } = source;
				const body = { link, targetType: target.type, targetId: target.id };
				const status = BoardImportJobStatus.WAITING;

				return { loggedInClient, teacherUser, link, source, target, body, status };
			};

			it('should return status 201 with the id and the status of the job', async () => {
				const { loggedInClient, source, body, status } = await setup();

				const response = await loggedInClient.post('', body);

				expect(response.status).toEqual(201);
				expect(response.body).toEqual({
					id: expect.any(String),
					status,
					sourceType: source.type,
					createdAt: expect.any(String),
					expiresAt: expect.any(String),
					sourceLink: source.link,
					notes: [],
				});
			});

			it('should store the job', async () => {
				const { loggedInClient, teacherUser, link, source, target, body, status } = await setup();

				const response = await loggedInClient.post('', body);

				const { id } = response.body as BoardImportJobResponse;
				const entity = await em.findOneOrFail(BoardImportJobEntity, { id });
				expect(entity).toMatchObject({
					link,
					sourceType: source.type,
					targetType: target.type,
					targetId: new ObjectId(target.id),
					status,
					userId: new ObjectId(teacherUser.id),
					expiresAt: expect.any(Date),
				});
			});

			it('should send the id of the job to the import job queue', async () => {
				const { loggedInClient, body } = await setup();

				const response = await loggedInClient.post('', body);

				const { id } = response.body as BoardImportJobResponse;
				const message = await amqpConnection.channel.get(BoardImportEvents.IMPORT_JOB, { noAck: true });
				expect(message && JSON.parse(message.content.toString())).toEqual({ jobId: id });
			});
		});

		describe.each([
			{ name: 'has an IP address as host', link: 'https://127.0.0.1/board', type: 'BOARD_IMPORT_LINK_INVALID' },
			{ name: 'has a port', link: 'https://www.taskcards.de:8443/board', type: 'BOARD_IMPORT_LINK_INVALID' },
			{
				name: 'has a host with a dot at the end',
				link: 'https://www.taskcards.de\u3002/board',
				type: 'BOARD_IMPORT_LINK_INVALID',
			},
			{
				name: 'does not point to a known source',
				link: 'https://example.com/board',
				type: 'BOARD_IMPORT_SOURCE_UNKNOWN',
			},
		])('when the link $name', ({ link, type }) => {
			const setup = async () => {
				const { loggedInClient } = await setupLoggedInClient();
				const { target } = buildTaskcardsJob();
				const body = { link, targetType: target.type, targetId: target.id };

				return { loggedInClient, body };
			};

			it('should return status 400 with the type of the error', async () => {
				const { loggedInClient, body } = await setup();

				const response = await loggedInClient.post('', body);

				expect(response.status).toEqual(400);
				expect(response.body).toEqual(expect.objectContaining({ type }));
			});

			it('should not show the link in the response', async () => {
				const { loggedInClient, body } = await setup();

				const response = await loggedInClient.post('', body);

				expect(response.text).not.toContain(link);
			});

			it('should not store a job', async () => {
				const { loggedInClient, body } = await setup();

				const countBefore = await em.count(BoardImportJobEntity);

				await loggedInClient.post('', body);

				const countAfter = await em.count(BoardImportJobEntity);
				expect(countAfter).toEqual(countBefore);
			});

			it('should not send a message to the import job queue', async () => {
				const { loggedInClient, body } = await setup();

				await loggedInClient.post('', body);

				const message = await amqpConnection.channel.get(BoardImportEvents.IMPORT_JOB, { noAck: true });
				expect(message).toBe(false);
			});
		});

		describe('when the source is switched off', () => {
			const setup = async () => {
				const { loggedInClient } = await setupLoggedInClient();
				const { source, target } = buildTaskcardsJob();
				const body = { link: source.link, targetType: target.type, targetId: target.id };
				const type = 'BOARD_IMPORT_SOURCE_DISABLED';
				await setSourceSwitch(source.type, false);

				return { loggedInClient, body, type };
			};

			it('should return status 403 with the type of the error', async () => {
				const { loggedInClient, body, type } = await setup();

				const response = await loggedInClient.post('', body);

				expect(response.status).toEqual(403);
				expect(response.body).toEqual(expect.objectContaining({ type }));
			});

			it('should not store a job', async () => {
				const { loggedInClient, body } = await setup();

				const countBefore = await em.count(BoardImportJobEntity);

				await loggedInClient.post('', body);

				const countAfter = await em.count(BoardImportJobEntity);
				expect(countAfter).toEqual(countBefore);
			});

			it('should not send a message to the import job queue', async () => {
				const { loggedInClient, body } = await setup();

				await loggedInClient.post('', body);

				const message = await amqpConnection.channel.get(BoardImportEvents.IMPORT_JOB, { noAck: true });
				expect(message).toBe(false);
			});
		});

		describe('when the user has as many open jobs as the limit permits', () => {
			const setup = async () => {
				const { loggedInClient, teacherUser } = await setupLoggedInClient();
				const { source, target } = buildTaskcardsJob();
				const body = { link: source.link, targetType: target.type, targetId: target.id };
				const type = 'BOARD_IMPORT_JOB_LIMIT_REACHED';
				const { maxOpenJobsPerUser } = app.get<BoardImportConfig>(BOARD_IMPORT_CONFIG_TOKEN);
				const openJobs = boardImportJobEntityFactory.buildList(maxOpenJobsPerUser, {
					userId: new ObjectId(teacherUser.id),
					status: BoardImportJobStatus.RUNNING,
				});
				await em.persist(openJobs).flush();
				em.clear();

				return { loggedInClient, body, type };
			};

			it('should return status 429 with the type of the error', async () => {
				const { loggedInClient, body, type } = await setup();

				const response = await loggedInClient.post('', body);

				expect(response.status).toEqual(429);
				expect(response.body).toEqual(expect.objectContaining({ type }));
			});

			it('should not store a job', async () => {
				const { loggedInClient, body } = await setup();

				const countBefore = await em.count(BoardImportJobEntity);

				await loggedInClient.post('', body);

				const countAfter = await em.count(BoardImportJobEntity);
				expect(countAfter).toEqual(countBefore);
			});
		});

		describe('when the source is switched on again', () => {
			const setup = async () => {
				const { loggedInClient } = await setupLoggedInClient();
				const { source, target } = buildTaskcardsJob();
				const body = { link: source.link, targetType: target.type, targetId: target.id };
				await setSourceSwitch(source.type, false);
				const rejectedResponse = await loggedInClient.post('', body);
				await setSourceSwitch(source.type, true);

				return { loggedInClient, body, rejectedResponse };
			};

			it('should reject the start while the source is off and accept it after', async () => {
				const { loggedInClient, body, rejectedResponse } = await setup();

				const response = await loggedInClient.post('', body);

				expect(rejectedResponse.status).toEqual(403);
				expect(response.status).toEqual(201);
			});
		});

		describe('when the content is the Edumaps export of a sticker wall', () => {
			const setup = async () => {
				const { loggedInClient } = await setupLoggedInClient();
				const { target } = buildTaskcardsJob();
				const content = readEdumapsFixture('export-sticker-wall.json');
				const body = {
					sourceType: BOARD_IMPORT_EDUMAPS_SOURCE_TYPE,
					content,
					targetType: target.type,
					targetId: target.id,
				};

				return { loggedInClient, body };
			};

			it('should return status 201', async () => {
				const { loggedInClient, body } = await setup();

				const response = await loggedInClient.post('', body);

				expect(response.status).toEqual(201);
			});
		});

		describe('when the content is an Edumaps export', () => {
			const setup = async () => {
				const { loggedInClient, teacherUser } = await setupLoggedInClient();
				const { target } = buildTaskcardsJob();
				const sourceType = BOARD_IMPORT_EDUMAPS_SOURCE_TYPE;
				const content = readEdumapsFixture(edumapsExportFixture);
				const body = { sourceType, content, targetType: target.type, targetId: target.id };
				const status = BoardImportJobStatus.WAITING;

				return { loggedInClient, teacherUser, sourceType, content, target, body, status };
			};

			it('should return status 201 with the id and the status of the job, without the content', async () => {
				const { loggedInClient, sourceType, body, status } = await setup();

				const response = await loggedInClient.post('', body);

				expect(response.status).toEqual(201);
				expect(response.body).toEqual({
					id: expect.any(String),
					status,
					sourceType,
					createdAt: expect.any(String),
					expiresAt: expect.any(String),
					notes: [],
				});
			});

			it('should store the job with the content and without a link', async () => {
				const { loggedInClient, teacherUser, sourceType, content, target, body, status } = await setup();

				const response = await loggedInClient.post('', body);

				const { id } = response.body as BoardImportJobResponse;
				const document = await em.getCollection(BoardImportJobEntity).findOne({ _id: new ObjectId(id) });
				expect(document).toMatchObject({
					content,
					sourceType,
					targetType: target.type,
					targetId: new ObjectId(target.id),
					status,
					userId: new ObjectId(teacherUser.id),
					expiresAt: expect.any(Date),
				});
				expect(document?.link).toBeUndefined();
			});

			it('should send the id of the job to the import job queue', async () => {
				const { loggedInClient, body } = await setup();

				const response = await loggedInClient.post('', body);

				const { id } = response.body as BoardImportJobResponse;
				const message = await amqpConnection.channel.get(BoardImportEvents.IMPORT_JOB, { noAck: true });
				expect(message && JSON.parse(message.content.toString())).toEqual({ jobId: id });
			});
		});

		describe.each([
			{
				name: 'is larger than the limit of Edumaps',
				sourceType: BOARD_IMPORT_EDUMAPS_SOURCE_TYPE,
				content: `{"formatversion":2,"mapdata":{"title":"${'a'.repeat(BOARD_IMPORT_EDUMAPS_EXPORT_MAX_SIZE_IN_BYTES)}"}}`,
				status: 413,
				type: 'BOARD_IMPORT_FILE_TOO_LARGE',
			},
			{
				name: 'is not JSON',
				sourceType: BOARD_IMPORT_EDUMAPS_SOURCE_TYPE,
				content: 'secret text of a file',
				status: 400,
				type: 'BOARD_IMPORT_EDUMAPS_FILE_NOT_JSON',
			},
			{
				name: 'is an Edumaps export of the format version 1',
				sourceType: BOARD_IMPORT_EDUMAPS_SOURCE_TYPE,
				content: '{"formatversion":1,"mapdata":{"title":"secret title"}}',
				status: 400,
				type: 'BOARD_IMPORT_EDUMAPS_FORMAT_VERSION_NOT_SUPPORTED',
			},
			{
				name: 'is JSON of another tool',
				sourceType: BOARD_IMPORT_EDUMAPS_SOURCE_TYPE,
				content: '{"board":{"name":"secret title"}}',
				status: 400,
				type: 'BOARD_IMPORT_EDUMAPS_FORMAT_VERSION_NOT_SUPPORTED',
			},
			{
				name: 'is an Edumaps export without the title of the map',
				sourceType: BOARD_IMPORT_EDUMAPS_SOURCE_TYPE,
				content: '{"formatversion":2,"mapdata":{"tags":"secret tags"}}',
				status: 400,
				type: 'BOARD_IMPORT_EDUMAPS_MAP_TITLE_MISSING',
			},
			{
				name: 'has the type of a source that accepts only links',
				sourceType: BOARD_IMPORT_TASKCARDS_SOURCE_TYPE,
				content: readEdumapsFixture(edumapsExportFixture),
				status: 400,
				type: 'BOARD_IMPORT_SOURCE_UNKNOWN',
			},
			{
				name: 'has the type of a source that does not exist',
				sourceType: 'not-a-source',
				content: readEdumapsFixture(edumapsExportFixture),
				status: 400,
				type: 'BOARD_IMPORT_SOURCE_UNKNOWN',
			},
		])('when the content $name', ({ sourceType, content, status, type }) => {
			const setup = async () => {
				const { loggedInClient } = await setupLoggedInClient();
				const { target } = buildTaskcardsJob();
				const body = { sourceType, content, targetType: target.type, targetId: target.id };

				return { loggedInClient, body };
			};

			it('should return the status with the type of the error', async () => {
				const { loggedInClient, body } = await setup();

				const response = await loggedInClient.post('', body);

				expect(response.status).toEqual(status);
				expect(response.body).toEqual(expect.objectContaining({ type }));
			});

			it('should not show the content in the response', async () => {
				const { loggedInClient, body } = await setup();

				const response = await loggedInClient.post('', body);

				expect(response.text).not.toContain('secret');
				expect(response.text).not.toContain('formatversion');
			});

			it('should not store a job', async () => {
				const { loggedInClient, body } = await setup();

				const countBefore = await em.count(BoardImportJobEntity);

				await loggedInClient.post('', body);

				const countAfter = await em.count(BoardImportJobEntity);
				expect(countAfter).toEqual(countBefore);
			});

			it('should not send a message to the import job queue', async () => {
				const { loggedInClient, body } = await setup();

				await loggedInClient.post('', body);

				const message = await amqpConnection.channel.get(BoardImportEvents.IMPORT_JOB, { noAck: true });
				expect(message).toBe(false);
			});
		});

		describe('when the call has a link and a content', () => {
			const setup = async () => {
				const { loggedInClient } = await setupLoggedInClient();
				const { source, target } = buildTaskcardsJob();
				const body = {
					link: source.link,
					sourceType: BOARD_IMPORT_EDUMAPS_SOURCE_TYPE,
					content: readEdumapsFixture(edumapsExportFixture),
					targetType: target.type,
					targetId: target.id,
				};

				return { loggedInClient, body };
			};

			it('should return status 400 and store no job', async () => {
				const { loggedInClient, body } = await setup();

				const countBefore = await em.count(BoardImportJobEntity);

				const response = await loggedInClient.post('', body);

				const countAfter = await em.count(BoardImportJobEntity);
				expect(response.status).toEqual(400);
				expect(countAfter).toEqual(countBefore);
			});
		});

		describe('when the content is an Edumaps export and Edumaps is switched off', () => {
			const setup = async () => {
				const { loggedInClient } = await setupLoggedInClient();
				const { target } = buildTaskcardsJob();
				const body = {
					sourceType: BOARD_IMPORT_EDUMAPS_SOURCE_TYPE,
					content: readEdumapsFixture(edumapsExportFixture),
					targetType: target.type,
					targetId: target.id,
				};
				const type = 'BOARD_IMPORT_SOURCE_DISABLED';
				await setSourceSwitch(BOARD_IMPORT_EDUMAPS_SOURCE_TYPE, false);

				return { loggedInClient, body, type };
			};

			it('should return status 403 with the type of the error and store no job', async () => {
				const { loggedInClient, body, type } = await setup();

				const countBefore = await em.count(BoardImportJobEntity);

				const response = await loggedInClient.post('', body);

				const countAfter = await em.count(BoardImportJobEntity);
				expect(response.status).toEqual(403);
				expect(response.body).toEqual(expect.objectContaining({ type }));
				expect(countAfter).toEqual(countBefore);
			});

			it('should still accept a TaskCards link', async () => {
				const { loggedInClient } = await setup();
				const { source, target } = buildTaskcardsJob();

				const response = await loggedInClient.post('', {
					link: source.link,
					targetType: target.type,
					targetId: target.id,
				});

				expect(response.status).toEqual(201);
			});
		});

		describe('when the registered sources are read', () => {
			const setup = () => {
				const sourceTypes = sourceRegistry.getAll().map((definition) => definition.type);

				return { sourceTypes };
			};

			it('should contain the TaskCards source', () => {
				const { sourceTypes } = setup();

				expect(sourceTypes).toContain(BOARD_IMPORT_TASKCARDS_SOURCE_TYPE);
			});

			it('should contain the Edumaps source', () => {
				const { sourceTypes } = setup();

				expect(sourceTypes).toContain(BOARD_IMPORT_EDUMAPS_SOURCE_TYPE);
			});

			it('should contain the Padlet source', () => {
				const { sourceTypes } = setup();

				expect(sourceTypes).toContain(BOARD_IMPORT_PADLET_SOURCE_TYPE);
			});
		});

		describe('when the switches of all sources are read', () => {
			const setup = () => {
				const switchKeys = sourceRegistry.getAll().map((definition) => definition.switchKey);

				return { switchKeys };
			};

			it('should find a boolean key in the runtime config for each source', async () => {
				const { switchKeys } = setup();

				const values = await Promise.all(switchKeys.map((key) => runtimeConfigService.getBoolean(key)));

				expect(switchKeys.length).toBeGreaterThan(0);
				expect(values.map((value) => typeof value)).toEqual(switchKeys.map(() => 'boolean'));
			});
		});

		describe('when the link has no https scheme', () => {
			const setup = async () => {
				const { loggedInClient } = await setupLoggedInClient();
				const { target } = buildTaskcardsJob();
				const link = 'http://www.taskcards.de/board';
				const body = { link, targetType: target.type, targetId: target.id };

				const type = 'API_VALIDATION_ERROR';

				return { loggedInClient, body, type };
			};

			it('should return status 400 with the type of the error', async () => {
				const { loggedInClient, body, type } = await setup();

				const response = await loggedInClient.post('', body);

				expect(response.status).toEqual(400);
				expect(response.body).toEqual(expect.objectContaining({ type }));
			});
		});

		describe('when the link has no scheme', () => {
			const setup = async () => {
				const { loggedInClient } = await setupLoggedInClient();
				const { target } = buildTaskcardsJob();
				const link = 'www.taskcards.de/board';
				const body = { link, targetType: target.type, targetId: target.id };

				const type = 'API_VALIDATION_ERROR';

				return { loggedInClient, body, type };
			};

			it('should return status 400 with the type of the error', async () => {
				const { loggedInClient, body, type } = await setup();

				const response = await loggedInClient.post('', body);

				expect(response.status).toEqual(400);
				expect(response.body).toEqual(expect.objectContaining({ type }));
			});
		});

		describe('when the link contains credentials', () => {
			const setup = async () => {
				const { loggedInClient } = await setupLoggedInClient();
				const { target } = buildTaskcardsJob();
				const link = 'https://user:password@www.taskcards.de/board';
				const body = { link, targetType: target.type, targetId: target.id };

				const type = 'API_VALIDATION_ERROR';

				return { loggedInClient, body, type };
			};

			it('should return status 400 with the type of the error', async () => {
				const { loggedInClient, body, type } = await setup();

				const response = await loggedInClient.post('', body);

				expect(response.status).toEqual(400);
				expect(response.body).toEqual(expect.objectContaining({ type }));
			});
		});

		describe('when the link is missing', () => {
			const setup = async () => {
				const { loggedInClient } = await setupLoggedInClient();
				const { target } = buildTaskcardsJob();
				const body = { targetType: target.type, targetId: target.id };

				return { loggedInClient, body };
			};

			it('should return status 400', async () => {
				const { loggedInClient, body } = await setup();

				const response = await loggedInClient.post('', body);

				expect(response.status).toEqual(400);
			});
		});

		describe('when the target type is not valid', () => {
			const setup = async () => {
				const { loggedInClient } = await setupLoggedInClient();
				const { source, target } = buildTaskcardsJob();
				const { link } = source;
				const body = { link, targetType: 'user', targetId: target.id };

				return { loggedInClient, body };
			};

			it('should return status 400', async () => {
				const { loggedInClient, body } = await setup();

				const response = await loggedInClient.post('', body);

				expect(response.status).toEqual(400);
			});
		});

		describe('when the target id is not a valid id', () => {
			const setup = async () => {
				const { loggedInClient } = await setupLoggedInClient();
				const { source, target } = buildTaskcardsJob();
				const { link } = source;
				const body = { link, targetType: target.type, targetId: 'invalid-id' };

				return { loggedInClient, body };
			};

			it('should return status 400', async () => {
				const { loggedInClient, body } = await setup();

				const response = await loggedInClient.post('', body);

				expect(response.status).toEqual(400);
			});
		});
	});

	describe('[GET] board-import/jobs', () => {
		describe('when the user is not logged in', () => {
			it('should return status 401', async () => {
				const response = await new TestApiClientBuilder(app, baseRouteName).build().get();

				expect(response.status).toEqual(401);
			});
		});

		describe('when the user and another user have jobs for the target', () => {
			const setup = async () => {
				const { loggedInClient, teacherUser } = await setupLoggedInClient();
				const userId = new ObjectId(teacherUser.id);
				const targetId = new ObjectId();
				const boardId = new ObjectId();
				const plan = boardPlanFactory.build();
				const waitingJob = boardImportJobEntityFactory.build({ userId, targetId });
				const runningJob = boardImportJobEntityFactory.build({
					userId,
					targetId,
					status: BoardImportJobStatus.RUNNING,
					plan,
					boardId,
				});
				const jobOfOtherTarget = boardImportJobEntityFactory.build({ userId });
				const jobOfOtherUser = boardImportJobEntityFactory.build({ targetId });
				await em.persist([waitingJob, runningJob, jobOfOtherTarget, jobOfOtherUser]).flush();
				await em
					.getCollection(BoardImportJobEntity)
					.updateOne({ _id: new ObjectId(waitingJob.id) }, { $set: { createdAt: new Date(Date.now() - 1000) } });
				em.clear();
				const query = { targetType: waitingJob.targetType, targetId: targetId.toHexString() };
				const progress = { total: 0, imported: 0 };

				return { loggedInClient, query, waitingJob, runningJob, boardId, progress };
			};

			it('should return only the jobs of the user for the target, the newest first', async () => {
				const { loggedInClient, query, waitingJob, runningJob, boardId, progress } = await setup();

				const response = await loggedInClient.get().query(query);

				expect(response.status).toEqual(200);
				expect(response.body).toEqual({
					data: [
						{
							...getExpectedJob(runningJob),
							boardId: boardId.toHexString(),
							notes: [],
							progress,
						},
						{ ...getExpectedJob(waitingJob), createdAt: expect.any(String), notes: [] },
					],
					total: 2,
					skip: 0,
					limit: 10,
				});
			});

			it('should return the requested page with the total number of jobs', async () => {
				const { loggedInClient, query, waitingJob } = await setup();

				const response = await loggedInClient.get().query({ ...query, skip: 1, limit: 1 });

				expect(response.status).toEqual(200);
				expect(response.body).toEqual({
					data: [{ ...getExpectedJob(waitingJob), createdAt: expect.any(String), notes: [] }],
					total: 2,
					skip: 1,
					limit: 1,
				});
			});
		});

		describe('when the user has a finished job for the target', () => {
			const setup = async () => {
				const { loggedInClient, teacherUser } = await setupLoggedInClient();
				const boardId = new ObjectId();
				const finishedJob = boardImportJobEntityFactory.build({
					userId: new ObjectId(teacherUser.id),
					status: BoardImportJobStatus.FINISHED,
					endedAt: new Date(),
					plan: boardPlanFactory.build(),
					boardId,
				});
				await em.persist(finishedJob).flush();
				em.clear();
				const query = { targetType: finishedJob.targetType, targetId: finishedJob.targetId.toHexString() };
				const progress = { total: 0, imported: 0 };

				return { loggedInClient, query, finishedJob, boardId, progress };
			};

			it('should return the job with the end time, the expiry time and the link of the source', async () => {
				const { loggedInClient, query, finishedJob, boardId, progress } = await setup();

				const response = await loggedInClient.get().query(query);

				expect(response.status).toEqual(200);
				expect(response.body).toEqual({
					data: [{ ...getExpectedJob(finishedJob), boardId: boardId.toHexString(), notes: [], progress }],
					total: 1,
					skip: 0,
					limit: 10,
				});
			});
		});

		describe('when only another user has jobs for the target', () => {
			const setup = async () => {
				const { loggedInClient } = await setupLoggedInClient();
				const jobOfOtherUser = boardImportJobEntityFactory.build();
				await em.persist(jobOfOtherUser).flush();
				em.clear();
				const query = { targetType: jobOfOtherUser.targetType, targetId: jobOfOtherUser.targetId.toHexString() };

				return { loggedInClient, query };
			};

			it('should return an empty list', async () => {
				const { loggedInClient, query } = await setup();

				const response = await loggedInClient.get().query(query);

				expect(response.status).toEqual(200);
				expect(response.body).toEqual({ data: [], total: 0, skip: 0, limit: 10 });
			});
		});

		describe('when the target id is not a valid id', () => {
			const setup = async () => {
				const { loggedInClient } = await setupLoggedInClient();
				const query = { targetType: BoardImportTargetType.ROOM, targetId: 'invalid-id' };

				return { loggedInClient, query };
			};

			it('should return status 400', async () => {
				const { loggedInClient, query } = await setup();

				const response = await loggedInClient.get().query(query);

				expect(response.status).toEqual(400);
			});
		});
	});

	describe('[GET] board-import/jobs/:jobId', () => {
		describe('when the user is not authenticated', () => {
			const setup = () => {
				const { id } = boardImportJobFactory.build();

				return { id };
			};

			it('should return status 401', async () => {
				const { id } = setup();

				const response = await new TestApiClientBuilder(app, baseRouteName).build().get(id);

				expect(response.status).toEqual(401);
			});
		});

		describe('when the user started the job', () => {
			const setup = async () => {
				const { loggedInClient, teacherUser } = await setupLoggedInClient();
				const entity = boardImportJobEntityFactory.build({ userId: new ObjectId(teacherUser.id) });
				await em.persist(entity).flush();
				em.clear();

				return { loggedInClient, entity };
			};

			it('should return status 200 with the id and the status of the job', async () => {
				const { loggedInClient, entity } = await setup();

				const response = await loggedInClient.get(entity.id);

				expect(response.status).toEqual(200);
				expect(response.body).toEqual({ ...getExpectedJob(entity), notes: [] });
			});
		});

		describe('when the job of the user has the content of an export file', () => {
			const setup = async () => {
				const { loggedInClient, teacherUser } = await setupLoggedInClient();
				const content = readEdumapsFixture(edumapsExportFixture);
				const entity = boardImportJobEntityFactory.build({
					userId: new ObjectId(teacherUser.id),
					link: undefined,
					content,
					sourceType: BOARD_IMPORT_EDUMAPS_SOURCE_TYPE,
				});
				await em.persist(entity).flush();
				em.clear();

				return { loggedInClient, entity };
			};

			it('should return status 200 without the content', async () => {
				const { loggedInClient, entity } = await setup();

				const response = await loggedInClient.get(entity.id);

				expect(response.status).toEqual(200);
				expect(response.body).toEqual({ ...getExpectedJob(entity), notes: [] });
			});
		});

		describe('when the job of the user is finished with notes', () => {
			const setup = async () => {
				const { loggedInClient, teacherUser } = await setupLoggedInClient();
				const notes = [
					{ type: BoardImportNoteType.BOARD_DESCRIPTION_LEFT_OUT },
					{
						type: BoardImportNoteType.ELEMENT_LEFT_OUT,
						sectionTitle: 'Section',
						cardTitle: 'Card',
						elementType: 'not-supported',
						elementKind: 'contact',
					},
					{
						type: BoardImportNoteType.FILE_REPLACED_BY_LINK,
						sectionTitle: 'Section',
						cardTitle: 'Card',
						elementType: 'file',
					},
				];
				const entity = boardImportJobEntityFactory.build({
					userId: new ObjectId(teacherUser.id),
					status: BoardImportJobStatus.FINISHED,
					plan: boardPlanFactory.build({ notes }),
				});
				await em.persist(entity).flush();
				em.clear();
				const progress = { total: 0, imported: 0 };

				return { loggedInClient, entity, notes, progress };
			};

			it('should return the notes of the plan', async () => {
				const { loggedInClient, entity, notes, progress } = await setup();

				const response = await loggedInClient.get(entity.id);

				expect(response.status).toEqual(200);
				expect(response.body).toEqual({ ...getExpectedJob(entity), notes, progress });
			});
		});

		describe('when the job of the user is running with a plan and checkpoints', () => {
			const setup = async () => {
				const { loggedInClient, teacherUser } = await setupLoggedInClient();
				const plan = boardPlanFactory.build({
					columns: [
						{ title: 'First', cards: [{ title: 'Card', elements: [] }] },
						{
							title: 'Second',
							cards: [
								{
									title: 'Card',
									elements: [
										{ type: PlannedElementType.FILE, url: 'https://files.example/1', name: 'first.pdf' },
										{ type: PlannedElementType.FILE, url: 'https://files.example/2', name: 'second.pdf' },
									],
								},
							],
						},
					],
				});
				const note: BoardImportNote = {
					type: BoardImportNoteType.ELEMENT_SIMPLIFIED,
					sectionTitle: 'First',
					cardTitle: 'Card',
					elementType: PlannedElementType.VIDEO_CONFERENCE,
				};
				const entity = boardImportJobEntityFactory.build({
					userId: new ObjectId(teacherUser.id),
					status: BoardImportJobStatus.RUNNING,
					plan,
					checkpoints: [
						{ columnId: new ObjectId(), cardIds: [new ObjectId()], notes: [note] },
						{
							columnId: new ObjectId(),
							cardIds: [],
							openCard: { cardId: new ObjectId(), elementIds: [new ObjectId(), new ObjectId()], writtenElements: 1 },
						},
					],
				});
				await em.persist(entity).flush();
				em.clear();
				// 2 cards. The second card is not complete: one of its files is not transferred.
				const progress = { total: 2, imported: 1 };

				return { loggedInClient, entity, note, progress };
			};

			it('should return the progress in cards and the notes of the checkpoints', async () => {
				const { loggedInClient, entity, note, progress } = await setup();

				const response = await loggedInClient.get(entity.id);

				expect(response.status).toEqual(200);
				expect(response.body).toEqual({ ...getExpectedJob(entity), notes: [note], progress });
			});
		});

		describe('when the job of the user is failed', () => {
			const setup = async () => {
				const { loggedInClient, teacherUser } = await setupLoggedInClient();
				const failureReason = BoardImportJobLogReason.SOURCE_NOT_READABLE;
				const entity = boardImportJobEntityFactory.build({
					userId: new ObjectId(teacherUser.id),
					status: BoardImportJobStatus.FAILED,
					failureReason,
				});
				await em.persist(entity).flush();
				em.clear();

				return { loggedInClient, entity, failureReason };
			};

			it('should return the reason of the failure', async () => {
				const { loggedInClient, entity, failureReason } = await setup();

				const response = await loggedInClient.get(entity.id);

				expect(response.status).toEqual(200);
				expect(response.body).toEqual({ ...getExpectedJob(entity), failureReason, notes: [] });
			});
		});

		describe('when another user started the job', () => {
			const setup = async () => {
				const { loggedInClient } = await setupLoggedInClient();
				const entity = boardImportJobEntityFactory.build();
				await em.persist(entity).flush();
				em.clear();

				return { loggedInClient, entity };
			};

			it('should return status 404', async () => {
				const { loggedInClient, entity } = await setup();

				const response = await loggedInClient.get(entity.id);

				expect(response.status).toEqual(404);
			});
		});

		describe('when the job does not exist', () => {
			const setup = async () => {
				const { loggedInClient } = await setupLoggedInClient();
				const { id } = boardImportJobFactory.build();

				return { loggedInClient, id };
			};

			it('should return status 404', async () => {
				const { loggedInClient, id } = await setup();

				const response = await loggedInClient.get(id);

				expect(response.status).toEqual(404);
			});
		});

		describe('when the job id is not a valid id', () => {
			const setup = async () => {
				const { loggedInClient } = await setupLoggedInClient();
				const jobId = 'invalid-id';

				return { loggedInClient, jobId };
			};

			it('should return status 400', async () => {
				const { loggedInClient, jobId } = await setup();

				const response = await loggedInClient.get(jobId);

				expect(response.status).toEqual(400);
			});
		});
	});

	describe('[POST] board-import/jobs/:jobId/hide', () => {
		type LoggedInClient = Awaited<ReturnType<typeof setupLoggedInClient>>['loggedInClient'];

		const findJobIds = async (loggedInClient: LoggedInClient, entity: BoardImportJobEntity): Promise<string[]> => {
			const query = { targetType: entity.targetType, targetId: entity.targetId.toHexString() };
			const response = await loggedInClient.get().query(query);
			const jobs = response.body as { data: BoardImportJobResponse[] };
			const jobIds = jobs.data.map((job) => job.id);

			return jobIds;
		};

		const setupJob = async (status: BoardImportJobStatus, createdAt = new Date(), startedAt?: Date) => {
			const { loggedInClient, teacherUser } = await setupLoggedInClient();
			const entity = boardImportJobEntityFactory.build({ userId: new ObjectId(teacherUser.id), status, startedAt });
			await em.persist(entity).flush();
			await em.getCollection(BoardImportJobEntity).updateOne({ _id: new ObjectId(entity.id) }, { $set: { createdAt } });
			em.clear();

			return { loggedInClient, entity };
		};

		describe('when the user is not authenticated', () => {
			const setup = () => {
				const { id } = boardImportJobFactory.build();

				return { id };
			};

			it('should return status 401', async () => {
				const { id } = setup();

				const response = await new TestApiClientBuilder(app, baseRouteName).build().post(`${id}/hide`);

				expect(response.status).toEqual(401);
			});
		});

		describe('when the user started the failed job', () => {
			const setup = () => setupJob(BoardImportJobStatus.FAILED);

			it('should return status 204', async () => {
				const { loggedInClient, entity } = await setup();

				const response = await loggedInClient.post(`${entity.id}/hide`);

				expect(response.status).toEqual(204);
			});

			it('should leave the job out of the list of jobs', async () => {
				const { loggedInClient, entity } = await setup();

				await loggedInClient.post(`${entity.id}/hide`);

				const jobIds = await findJobIds(loggedInClient, entity);
				expect(jobIds).toEqual([]);
			});

			it('should keep the job in the database', async () => {
				const { loggedInClient, entity } = await setup();

				await loggedInClient.post(`${entity.id}/hide`);

				const response = await loggedInClient.get(entity.id);
				expect(response.status).toEqual(200);
			});
		});

		describe('when another user started the failed job', () => {
			const setup = async () => {
				const { loggedInClient: clientOfOwner, entity } = await setupJob(BoardImportJobStatus.FAILED);
				const { loggedInClient } = await setupLoggedInClient();

				return { loggedInClient, clientOfOwner, entity };
			};

			it('should return status 404', async () => {
				const { loggedInClient, entity } = await setup();

				const response = await loggedInClient.post(`${entity.id}/hide`);

				expect(response.status).toEqual(404);
			});

			it('should keep the job in the list of jobs of its user', async () => {
				const { loggedInClient, clientOfOwner, entity } = await setup();

				await loggedInClient.post(`${entity.id}/hide`);

				const jobIds = await findJobIds(clientOfOwner, entity);
				expect(jobIds).toEqual([entity.id]);
			});
		});

		const getOverdueDates = (): { createdAt: Date; startedAt: Date } => {
			const { openJobMaxAgeInHours, jobMaxDurationInMinutes } = app.get<BoardImportConfig>(BOARD_IMPORT_CONFIG_TOKEN);
			const createdAt = new Date(Date.now() - (openJobMaxAgeInHours + 1) * 60 * 60 * 1000);
			const startedAt = new Date(Date.now() - (jobMaxDurationInMinutes + 1) * 60 * 1000);

			return { createdAt, startedAt };
		};

		describe.each([
			['waiting and not overdue', BoardImportJobStatus.WAITING, (): [Date?, Date?] => []],
			['finished', BoardImportJobStatus.FINISHED, (): [Date?, Date?] => [getOverdueDates().createdAt]],
			[
				'running, created above the maximum age of open jobs, but started below its maximum duration',
				BoardImportJobStatus.RUNNING,
				(): [Date?, Date?] => [getOverdueDates().createdAt, new Date()],
			],
		])('when the job of the user is %s', (_, status, getDates) => {
			const setup = () => setupJob(status, ...getDates());

			it('should return status 409 and keep the job in the list of jobs', async () => {
				const { loggedInClient, entity } = await setup();

				const response = await loggedInClient.post(`${entity.id}/hide`);

				expect(response.status).toEqual(409);
				const jobIds = await findJobIds(loggedInClient, entity);
				expect(jobIds).toEqual([entity.id]);
			});
		});

		describe.each([
			[
				'waiting, not started and created above the maximum age of open jobs',
				BoardImportJobStatus.WAITING,
				(): [Date?, Date?] => [getOverdueDates().createdAt],
			],
			[
				'running and started above its maximum duration',
				BoardImportJobStatus.RUNNING,
				(): [Date?, Date?] => [undefined, getOverdueDates().startedAt],
			],
		])('when the job of the user is %s', (_, status, getDates) => {
			const setup = () => setupJob(status, ...getDates());

			it('should return status 204, fail the job and leave it out of the list of jobs', async () => {
				const { loggedInClient, entity } = await setup();

				const response = await loggedInClient.post(`${entity.id}/hide`);

				expect(response.status).toEqual(204);
				const jobResponse = await loggedInClient.get(entity.id);
				expect((jobResponse.body as BoardImportJobResponse).status).toEqual(BoardImportJobStatus.FAILED);
				const jobIds = await findJobIds(loggedInClient, entity);
				expect(jobIds).toEqual([]);
			});
		});

		describe('when the job does not exist', () => {
			const setup = async () => {
				const { loggedInClient } = await setupLoggedInClient();
				const { id } = boardImportJobFactory.build();

				return { loggedInClient, id };
			};

			it('should return status 404', async () => {
				const { loggedInClient, id } = await setup();

				const response = await loggedInClient.post(`${id}/hide`);

				expect(response.status).toEqual(404);
			});
		});

		describe('when the job id is not a valid id', () => {
			const setup = async () => {
				const { loggedInClient } = await setupLoggedInClient();

				return { loggedInClient };
			};

			it('should return status 400', async () => {
				const { loggedInClient } = await setup();

				const response = await loggedInClient.post('not-an-id/hide');

				expect(response.status).toEqual(400);
			});
		});
	});
});

const publishJob = async (amqpConnection: AmqpConnection, jobId: string): Promise<void> => {
	await amqpConnection.publish('board-import', BoardImportEvents.IMPORT_JOB, { jobId });
};

const waitForStatus = async (
	em: EntityManager,
	id: string,
	status: BoardImportJobStatus
): Promise<BoardImportJobEntity> => {
	for (let i = 0; i < 100; i += 1) {
		const entity = await em.fork().findOneOrFail(BoardImportJobEntity, { id });
		if (entity.status === status) {
			return entity;
		}
		await new Promise((resolve) => {
			setTimeout(resolve, 50);
		});
	}

	throw new Error(`The job did not get the status ${status}`);
};

// The worker tests are in this file, because all tests use the same queue and must not run at the same time.
describe('Board Import Worker (queue)', () => {
	let app: INestApplication;
	let em: EntityManager;
	let amqpConnection: AmqpConnection;
	let runner: DeepMocked<BoardImportRunnerService>;
	let config: BoardImportConfig;

	beforeAll(async () => {
		config = new BoardImportConfig();
		config.jobRetryDelayInSeconds = 0;

		const module = await Test.createTestingModule({
			imports: [BoardImportWorkerTestModule],
		})
			.overrideProvider(BOARD_IMPORT_CONFIG_TOKEN)
			.useValue(config)
			.overrideProvider(BoardImportRunnerService)
			.useValue(createMock<BoardImportRunnerService>())
			.compile();

		app = module.createNestApplication();
		await app.init();
		em = module.get(EntityManager);
		amqpConnection = module.get(AmqpConnection);
		runner = module.get(BoardImportRunnerService);
	});

	afterEach(() => {
		jest.resetAllMocks();
	});

	afterAll(async () => {
		await amqpConnection.channel.purgeQueue(BoardImportEvents.IMPORT_JOB);
		await app.close();
	});

	const setupQueuedJob = async () => {
		const entity = boardImportJobEntityFactory.build();
		await em.persist(entity).flush();
		em.clear();

		const publishQueuedJob = (): Promise<void> => publishJob(amqpConnection, entity.id);

		return { id: entity.id, publishJob: publishQueuedJob };
	};

	describe('when a job is in the queue', () => {
		const setup = async () => {
			const { id, publishJob } = await setupQueuedJob();
			let finishImport = (): void => {};

			const attempts = 1;

			runner.run.mockReturnValueOnce(
				new Promise<void>((resolve) => {
					finishImport = resolve;
				})
			);

			return { id, publishJob, finishImport: () => finishImport(), attempts };
		};

		it('should set the job to running while the import runs and to finished after it', async () => {
			const { id, publishJob, finishImport, attempts } = await setup();

			await publishJob();

			const runningJob = await waitForStatus(em, id, BoardImportJobStatus.RUNNING);
			expect(runningJob.attempts).toEqual(attempts);
			expect(runningJob.startedAt).toEqual(expect.any(Date));

			finishImport();

			const finishedJob = await waitForStatus(em, id, BoardImportJobStatus.FINISHED);
			expect(finishedJob.attempts).toEqual(attempts);
		});
	});

	describe('when the import fails on each delivery', () => {
		const setup = async () => {
			const { id, publishJob } = await setupQueuedJob();
			const maxAttempts = config.jobMaxAttempts;

			for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
				runner.run.mockRejectedValueOnce(new Error('import failed'));
			}

			return { id, publishJob, maxAttempts };
		};

		it('should process the job again until the maximum number of attempts and then set it to failed', async () => {
			const { id, publishJob, maxAttempts } = await setup();

			await publishJob();

			const failedJob = await waitForStatus(em, id, BoardImportJobStatus.FAILED);
			expect(failedJob.attempts).toEqual(maxAttempts);
			expect(runner.run).toHaveBeenCalledTimes(maxAttempts);
		});
	});

	describe('when the import fails on the first delivery only', () => {
		const setup = async () => {
			const { id, publishJob } = await setupQueuedJob();

			const attempts = 2;

			runner.run.mockRejectedValueOnce(new Error('import failed'));
			runner.run.mockResolvedValueOnce();

			return { id, publishJob, attempts };
		};

		it('should finish the job on the second attempt', async () => {
			const { id, publishJob, attempts } = await setup();

			await publishJob();

			const finishedJob = await waitForStatus(em, id, BoardImportJobStatus.FINISHED);
			expect(finishedJob.attempts).toEqual(attempts);
		});
	});
});

describe('Board Import Worker (import as the user)', () => {
	let app: INestApplication;
	let em: EntityManager;
	let amqpConnection: AmqpConnection;
	let boardsClient: DeepMocked<BoardsClientAdapter>;
	let columnClient: DeepMocked<ColumnClientAdapter>;
	let cardClient: DeepMocked<CardClientAdapter>;
	let sourceHttpClient: DeepMocked<BoardImportSourceHttpClientService>;
	let metaTagsClient: DeepMocked<MetaTagsClientAdapter>;
	let filesStorageClient: DeepMocked<FilesStorageClientAdapter>;
	let sourceService: BoardImportSourceService;

	const { link, type: sourceType } = taskcardsSource;
	const mockSource = (boardFixture: string): void => {
		const visitorBody = readTaskcardsFixture('create-visitor.json');
		const boardBody = readTaskcardsFixture(boardFixture);
		const url = 'https://www.taskcards.de/graphql';
		sourceHttpClient.request
			.mockResolvedValueOnce({ status: 200, body: visitorBody, url })
			.mockResolvedValueOnce({ status: 200, body: boardBody, url });
		sourceHttpClient.requestFile.mockImplementation(() => Promise.resolve(Readable.from(['content'])));
	};

	beforeAll(async () => {
		const module = await Test.createTestingModule({
			imports: [BoardImportWorkerTestModule],
		})
			.overrideProvider(BoardsClientAdapter)
			.useValue(createMock<BoardsClientAdapter>())
			.overrideProvider(ColumnClientAdapter)
			.useValue(createMock<ColumnClientAdapter>())
			.overrideProvider(CardClientAdapter)
			.useValue(createMock<CardClientAdapter>())
			.overrideProvider(BoardImportSourceHttpClientService)
			.useValue(createMock<BoardImportSourceHttpClientService>())
			.overrideProvider(MetaTagsClientAdapter)
			.useValue(createMock<MetaTagsClientAdapter>())
			.overrideProvider(FilesStorageClientAdapter)
			.useValue(createMock<FilesStorageClientAdapter>())
			// No H5P service runs in the test, so each H5P file stays a file. A plain function survives jest.resetAllMocks.
			.overrideProvider(BoardImportH5pImportService)
			.useValue({ canImport: (): boolean => false })
			.compile();

		app = module.createNestApplication();
		await app.init();
		em = module.get(EntityManager);
		amqpConnection = module.get(AmqpConnection);
		boardsClient = module.get(BoardsClientAdapter);
		columnClient = module.get(ColumnClientAdapter);
		cardClient = module.get(CardClientAdapter);
		sourceHttpClient = module.get(BoardImportSourceHttpClientService);
		metaTagsClient = module.get(MetaTagsClientAdapter);
		filesStorageClient = module.get(FilesStorageClientAdapter);
		sourceService = module.get(BoardImportSourceService);
	});

	afterEach(() => {
		jest.resetAllMocks();
	});

	afterAll(async () => {
		await amqpConnection.channel.purgeQueue(BoardImportEvents.IMPORT_JOB);
		await app.close();
	});

	describe('when the job of a user with an account is in the queue', () => {
		const setup = async () => {
			const { teacherUser, teacherAccount } = UserAndAccountTestFactory.buildTeacher();
			const entity = boardImportJobEntityFactory.build({ userId: new ObjectId(teacherUser.id), link, sourceType });
			await em.persist([teacherUser, teacherAccount, entity]).flush();
			em.clear();

			const boardId = new ObjectId().toHexString();
			const expectedClaims = {
				userId: teacherUser.id,
				accountId: teacherAccount.id,
				support: false,
				isServiceAccount: false,
			};

			boardsClient.createBoard.mockResolvedValueOnce({ id: boardId });
			boardsClient.getBoardSkeletonById.mockResolvedValueOnce(
				createMock<BoardResponse>({
					features: [BoardFeature.VIDEOCONFERENCE],
					allowedOperations: { manageVideoConference: true },
				})
			);
			boardsClient.createBoardColumn.mockImplementation(() =>
				Promise.resolve(createMock<ColumnResponse>({ id: new ObjectId().toHexString(), title: '', cards: [] }))
			);
			columnClient.createCard.mockImplementation((_token, _columnId, params) => {
				const elements = (params.requiredEmptyElements ?? []).map((type) =>
					createMock<CardResponse['elements'][number]>({ id: new ObjectId().toHexString(), type })
				);
				const card = createMock<CardResponse>({ id: new ObjectId().toHexString(), title: undefined, elements });

				return Promise.resolve(card);
			});
			mockSource('board-pinboard.json');
			const linkTitle = 'FWU';
			const linkUrl = 'https://fwu.de/';
			metaTagsClient.getMetaTags.mockResolvedValueOnce({
				url: linkUrl,
				title: linkTitle,
				description: '',
				type: MetaDataEntityType.EXTERNAL,
			});

			const expectedBoardTitle = 'Test Pinboard';
			const expectedColumnTitles = ['Green', 'Yellow', 'Red', 'No color'];
			const expectedCardTitles = ['FWU', 'Rich text', 'Foobar', 'Collapsed ugly card', 'Video call', 'PDF'];
			const expectedLastText = '<p>Picture + colors changed</p>';
			const expectedFormattedText = [
				'<p>Left</p><p>Right</p><p>Middle</p>',
				'<p><strong>Fat </strong><strong><i>Italic </i></strong><s><strong><i>ST</i></strong></s>',
				'<strong><i>\u00a0</i></strong><u><strong><i>Underline</i></strong></u>\u00a0<sub>sub</sub><sup>sup</sup>\u00a0</p>',
				'<p><br /></p><p>Link (but where?)</p><p><br /></p>',
				'<h4>H1</h4><h5>H2</h5><h5>H3</h5><h5>H6</h5>',
				'<ul><li>ul1</li><li>ul2</li></ul><ol><li>ol1</li><li>ol2</li></ol>',
				'<blockquote><p>A succeeding E2E test is what we want – Confuzius</p></blockquote>',
				'<p>Code code code<br />Still code<br />\u00a0</p><p>very huge and comic</p><p>very small and Times</p>',
			].join('');
			const expectedNoteTypes = [
				BoardImportNoteType.BOARD_DESCRIPTION_LEFT_OUT,
				BoardImportNoteType.TEXT_FORMATTING_LOST,
			];
			const expectedExporterNoteTypes = [BoardImportNoteType.ELEMENT_SIMPLIFIED];
			const expectedLink = { url: linkUrl, title: linkTitle };
			const expectedVideoConferenceTitle = 'Video call';
			const expectedFiles = [
				{
					url: 'https://taskcards.s3.hidrive.strato.com/attachments/6ea14b97-3630-49ed-a923-3c70e36ea2c8',
					name: 'img1.jpg',
					mimeType: 'image/jpeg',
				},
				{
					url: 'https://taskcards.s3.hidrive.strato.com/attachments/1b0bf8d0-3cad-4957-b031-dcf8d7d01594',
					name: 'img1.jpg',
					mimeType: 'image/jpeg',
				},
				{
					url: 'https://taskcards.s3.hidrive.strato.com/attachments/b49a53ac-2a25-46b7-8925-19c365f3dff8',
					name: 'FWU Katalog.pdf',
					mimeType: 'application/pdf',
				},
			];

			return {
				id: entity.id,
				boardId,
				expectedClaims,
				expectedBoardTitle,
				expectedColumnTitles,
				expectedCardTitles,
				expectedLastText,
				expectedFormattedText,
				expectedNoteTypes,
				expectedExporterNoteTypes,
				expectedLink,
				expectedVideoConferenceTitle,
				expectedFiles,
				schoolId: teacherUser.school.id,
			};
		};

		it('should create the board with a token of the user and store the board in the job', async () => {
			const { id, boardId, expectedClaims } = await setup();

			await publishJob(amqpConnection, id);

			const finishedJob = await waitForStatus(em, id, BoardImportJobStatus.FINISHED);
			const token = boardsClient.createBoard.mock.calls[0][0];
			const claims = JwtPayloadVo.fromJwtToken(token);
			expect(claims).toMatchObject(expectedClaims);
			expect(finishedJob.boardId?.toHexString()).toEqual(boardId);
		});

		it('should create the columns, cards and texts of the source board', async () => {
			const { id, expectedBoardTitle, expectedColumnTitles, expectedCardTitles, expectedLastText } = await setup();

			await publishJob(amqpConnection, id);

			await waitForStatus(em, id, BoardImportJobStatus.FINISHED);
			expect(boardsClient.createBoard).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({ title: expectedBoardTitle })
			);
			expect(columnClient.updateBoardColumnTitle.mock.calls.map((call) => call[2].title)).toEqual(expectedColumnTitles);
			expect(cardClient.updateCardTitle.mock.calls.map((call) => call[2].title)).toEqual(expectedCardTitles);
			expect(cardClient.updateCardElement).toHaveBeenCalledTimes(7);
			expect(cardClient.updateCardElement).toHaveBeenCalledWith(
				expect.anything(),
				expect.anything(),
				expect.objectContaining({
					data: expect.objectContaining({ content: expect.objectContaining({ text: expectedLastText }) }),
				})
			);
		});

		it('should convert the formats of a text to the formats of the text element', async () => {
			const { id, expectedFormattedText } = await setup();

			await publishJob(amqpConnection, id);

			await waitForStatus(em, id, BoardImportJobStatus.FINISHED);
			expect(cardClient.updateCardElement).toHaveBeenCalledWith(
				expect.anything(),
				expect.anything(),
				expect.objectContaining({
					data: expect.objectContaining({ content: expect.objectContaining({ text: expectedFormattedText }) }),
				})
			);
		});

		it('should create the link of a card as a link element with its preview', async () => {
			const { id, expectedLink } = await setup();

			await publishJob(amqpConnection, id);

			await waitForStatus(em, id, BoardImportJobStatus.FINISHED);
			expect(cardClient.updateCardElement).toHaveBeenCalledWith(
				expect.anything(),
				expect.anything(),
				expect.objectContaining({
					data: { type: ContentElementType.LINK, content: expect.objectContaining(expectedLink) },
				})
			);
		});

		it('should create the video conference of a card as a video conference element with the title of the card', async () => {
			const { id, expectedVideoConferenceTitle } = await setup();

			await publishJob(amqpConnection, id);

			await waitForStatus(em, id, BoardImportJobStatus.FINISHED);
			expect(cardClient.updateCardElement).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
				data: { type: ContentElementType.VIDEO_CONFERENCE, content: { title: expectedVideoConferenceTitle } },
			});
		});

		it('should load the files of the cards from the source and send them to the file storage', async () => {
			const { id, expectedFiles, schoolId } = await setup();

			await publishJob(amqpConnection, id);

			await waitForStatus(em, id, BoardImportJobStatus.FINISHED);
			expect(sourceHttpClient.requestFile.mock.calls.map(([request]) => request.url)).toEqual(
				expectedFiles.map((file) => file.url)
			);
			expect(filesStorageClient.uploadStream.mock.calls.map((call) => [call[1], call[4]])).toEqual(
				expectedFiles.map(() => [schoolId, FileRecordParentType.BOARDNODES])
			);
			expect(
				filesStorageClient.uploadStream.mock.calls.map(([, , , , , { name, mimeType }]) => {
					return { name, mimeType };
				})
			).toEqual(
				expectedFiles.map(({ name, mimeType }) => {
					return { name, mimeType };
				})
			);
		});

		it('should set the file name as the caption of each file element', async () => {
			const { id, expectedFiles } = await setup();

			await publishJob(amqpConnection, id);

			await waitForStatus(em, id, BoardImportJobStatus.FINISHED);
			expectedFiles.forEach(({ name }) => {
				expect(cardClient.updateCardElement).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
					data: { type: ContentElementType.FILE, content: { caption: name, alternativeText: '' } },
				});
			});
		});

		it('should store the import notes in the job', async () => {
			const { id, expectedNoteTypes, expectedExporterNoteTypes } = await setup();

			await publishJob(amqpConnection, id);

			const finishedJob = await waitForStatus(em, id, BoardImportJobStatus.FINISHED);
			const exporterNotes = (finishedJob.checkpoints ?? []).flatMap((checkpoint) => checkpoint.notes ?? []);
			expect(finishedJob.plan?.notes.map((note) => note.type)).toEqual(expectedNoteTypes);
			expect(exporterNotes.map((note) => note.type)).toEqual(expectedExporterNoteTypes);
		});
	});

	describe('when the job with an Edumaps export is in the queue', () => {
		const setup = async () => {
			const { teacherUser, teacherAccount } = UserAndAccountTestFactory.buildTeacher();
			const entity = boardImportJobEntityFactory.build({
				userId: new ObjectId(teacherUser.id),
				link: undefined,
				content: readEdumapsFixture(edumapsExportFixture),
				sourceType: BOARD_IMPORT_EDUMAPS_SOURCE_TYPE,
			});
			await em.persist([teacherUser, teacherAccount, entity]).flush();
			em.clear();

			const boardId = new ObjectId().toHexString();
			boardsClient.createBoard.mockResolvedValueOnce({ id: boardId });
			boardsClient.createBoardColumn.mockImplementation(() =>
				Promise.resolve(createMock<ColumnResponse>({ id: new ObjectId().toHexString(), title: '', cards: [] }))
			);
			columnClient.createCard.mockImplementation((_token, _columnId, params) => {
				const elements = (params.requiredEmptyElements ?? []).map((type) =>
					createMock<CardResponse['elements'][number]>({ id: new ObjectId().toHexString(), type })
				);
				const card = createMock<CardResponse>({ id: new ObjectId().toHexString(), title: undefined, elements });

				return Promise.resolve(card);
			});
			sourceHttpClient.requestFile.mockImplementation(() => Promise.resolve(Readable.from(['content'])));
			const expectedTeamText = 'Text of the team text';
			const expectedTeamTextUrl = 'https://team.edumaps.de/p/www_371448_84762_o4nzu9tdnc/export/html';
			const playerPages: Record<string, string> = {
				'https://www.edumaps.de/file/5801504382325554623.mp4/o507fq7':
					'<video controls><source src="/u/1/5801504382325554623.mp4" type="video/mp4"></video>',
				'https://www.edumaps.de/file/12475503967514792322.mp3/507lshb':
					'<audio controls><source src="/u/1/12475503967514792322.mp3" type="audio/mpeg"></audio>',
				'https://www.edumaps.de/file/15611058630230047387.mp3/l0qjho5': '<p>No player</p>',
			};
			sourceHttpClient.requestFilePage.mockImplementation(({ url }) => {
				if (url === expectedTeamTextUrl) {
					return Promise.resolve({ status: 200, url, body: expectedTeamText });
				}
				const page = playerPages[url];
				const answer =
					page === undefined ? { status: 200, url } : { status: 200, url, body: `<html><body>${page}</body></html>` };

				return Promise.resolve(answer);
			});
			const uploadedH5pLink = 'https://www.edumaps.de/file/11379516270189492021.h5p/lv8e443';
			const expectedPlayerLinks = Object.keys(playerPages);
			const expectedBoardTitle = 'Testboard';
			const expectedTarget = { parentId: entity.targetId.toHexString(), parentType: entity.targetType };
			const expectedColumnTitles = ['💡 Basics', '🎬 More colors and files', '✍️ More things', 'Unsupported stuff'];
			const expectedCardCount = 18;
			const expectedElementCount = 30;
			const expectedText = '<p>Comments, likes and evaluations</p>';
			const expectedFormattedText = [
				'<p><strong>Die </strong>3 <span style="color:#af1b1b">stärksten</span> Ideen <i>markieren</i> <u>😋</u> ',
				'<a href="https://fwu.de/" target="_blank" rel="noopener noreferrer">a link</a>.</p>',
				'<p>Tooltip (Mein Tooltip)</p><p>This is a Spoiler!</p><p>Equation: <span class="math-tex">\\( a^x \\)</span></p><p>Popup!</p><hr />',
				'<figure class="table"><table><thead><tr><th>Head 1</th><th>Head 2</th><th>Head 3</th></tr></thead>',
				'<tbody><tr><td>A1</td><td>A2</td><td>A3</td></tr><tr><td>B1</td><td>B2</td><td>B3</td></tr></tbody></table></figure>',
				'<ul><li>Eins</li><li>Zwei</li><li>Drei</li></ul><ol><li>Eins</li><li>Zwei</li><li>Drei</li></ol>',
				'<blockquote><p>Chocolate ice cream is the best. – Confuzius</p></blockquote>',
			].join('');
			const expectedCardWithFile = [
				{ type: PlannedElementType.TEXT, html: '<p>Hier steht text, dann ein Bild</p>' },
				{
					type: PlannedElementType.FILE,
					url: 'https://www.edumaps.de/file/2573465209542401875.png/81yofct',
					name: 'SVS.png',
					caption: 'SVS.png',
				},
				{ type: PlannedElementType.TEXT, html: '<p>Dann wieder Text</p>' },
			];
			const expectedFiles = [
				{ url: 'https://www.edumaps.de/u/1/5801504382325554623.mp4', name: 'Screencast_From_2026-11-30_16-09-31.mp4' },
				{ url: 'https://www.edumaps.de/u/1/12475503967514792322.mp3', name: 'Klackklack.mp3' },
				{ url: 'https://www.edumaps.de/file/2034267836428846571.jpg/jdie5aw', name: '2034267836428846571.jpg' },
				{ url: 'https://www.edumaps.de/file/1853094538484257625.pdf/onzck1o', name: '1853094538484257625.pdf' },
				{
					url: 'https://playout.edumaps.de/h5p/de.siemensstiftung.114444.h5p',
					name: 'True or false questions: Modes of vaccine action.h5p',
				},
				{ url: 'https://playout.edumaps.de/mp3/sodix-0001094029.mp3', name: 'Nur wohin? (Einfache Sprache-mp3).mp3' },
				{ url: uploadedH5pLink, name: '11379516270189492021.h5p' },
				{ url: 'https://www.edumaps.de/file/2573465209542401875.png/81yofct', name: 'SVS.png' },
				{
					url: 'https://playout.edumaps.de/odt/sodix-0001004518.odt',
					name: 'Arbeitsblatt "OER 04 Was haben Staatsschulden mit mir zu tun?".odt',
				},
				{
					url: 'https://playout.edumaps.de/mp3/de.siemensstiftung.101794.mp3',
					name: 'Sound collage: Types of noise.mp3',
				},
			];
			const h5pCardTitle = 'True or false questions: Modes of vaccine action';
			const expectedH5pElements = [
				{
					type: PlannedElementType.FILE,
					url: 'https://playout.edumaps.de/h5p/de.siemensstiftung.114444.h5p',
					name: `${h5pCardTitle}.h5p`,
					caption: h5pCardTitle,
					isH5p: true,
				},
				{ type: PlannedElementType.TEXT, html: expect.stringContaining('<p>Interactive exercise: ') as string },
			];
			const h5pNote = {
				type: BoardImportNoteType.ELEMENT_SIMPLIFIED,
				sectionTitle: '🎬 More colors and files',
				elementType: PlannedElementType.FILE,
				elementKind: H5P_ELEMENT_KIND,
			};
			const expectedH5pNotes = [
				{ ...h5pNote, cardTitle: h5pCardTitle },
				{ ...h5pNote, cardTitle: '' },
			];
			const expectedLeftOutElements = [
				{ cardTitle: 'Testbox', elementType: IntermediateElementType.FILE },
				{ cardTitle: 'Countdown', elementType: IntermediateElementType.NOT_SUPPORTED, elementKind: 'countdown' },
			];
			const expectedSimplifiedElements = [
				{ cardTitle: 'Questions', elementType: IntermediateElementType.NOT_SUPPORTED, elementKind: 'poll' },
				{ cardTitle: 'Checkboxes', elementType: IntermediateElementType.NOT_SUPPORTED, elementKind: 'checklist' },
			];
			const expectedCardColor = PlannedCardColor.GREEN;
			const expectedColumnColor = PlannedCardColor.DEEP_ORANGE;

			return {
				id: entity.id,
				boardId,
				expectedBoardTitle,
				expectedTarget,
				expectedColumnTitles,
				expectedCardCount,
				expectedElementCount,
				expectedText,
				expectedFormattedText,
				expectedCardWithFile,
				expectedFiles,
				expectedPlayerLinks,
				expectedH5pElements,
				expectedH5pNotes,
				expectedLeftOutElements,
				expectedSimplifiedElements,
				expectedTeamText,
				expectedTeamTextUrl,
				expectedCardColor,
				expectedColumnColor,
			};
		};

		it('should finish the job with a board that has the title of the map', async () => {
			const { id, boardId, expectedBoardTitle, expectedTarget } = await setup();

			await publishJob(amqpConnection, id);

			const finishedJob = await waitForStatus(em, id, BoardImportJobStatus.FINISHED);
			expect(finishedJob.boardId?.toHexString()).toEqual(boardId);
			expect(boardsClient.createBoard).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({ title: expectedBoardTitle, ...expectedTarget })
			);
		});

		it('should create one column for each column of the map and one card with its elements for each box', async () => {
			const { id, expectedColumnTitles, expectedCardCount, expectedElementCount, expectedText } = await setup();

			await publishJob(amqpConnection, id);

			await waitForStatus(em, id, BoardImportJobStatus.FINISHED);
			expect(columnClient.updateBoardColumnTitle.mock.calls.map((call) => call[2].title)).toEqual(expectedColumnTitles);
			expect(columnClient.createCard).toHaveBeenCalledTimes(expectedCardCount);
			expect(cardClient.updateCardElement).toHaveBeenCalledTimes(expectedElementCount);
			expect(cardClient.updateCardElement).toHaveBeenCalledWith(
				expect.anything(),
				expect.anything(),
				expect.objectContaining({
					data: expect.objectContaining({ content: expect.objectContaining({ text: expectedText }) }),
				})
			);
		});

		it('should plan the card colour of the box with a colour and the colour of its column for the others', async () => {
			const { id, expectedCardColor, expectedColumnColor } = await setup();

			await publishJob(amqpConnection, id);

			const finishedJob = await waitForStatus(em, id, BoardImportJobStatus.FINISHED);
			const [cardWithColor, cardWithoutColor] = finishedJob.plan?.columns[1].cards ?? [];
			expect(cardWithColor.color).toEqual(expectedCardColor);
			expect(cardWithoutColor.color).toEqual(expectedColumnColor);
		});

		it('should convert the markup of a box to the formats of the text element', async () => {
			const { id, expectedFormattedText } = await setup();

			await publishJob(amqpConnection, id);

			await waitForStatus(em, id, BoardImportJobStatus.FINISHED);
			expect(cardClient.updateCardElement).toHaveBeenCalledWith(
				expect.anything(),
				expect.anything(),
				expect.objectContaining({
					data: expect.objectContaining({ content: expect.objectContaining({ text: expectedFormattedText }) }),
				})
			);
		});

		it('should plan the file of a box at its place between the texts', async () => {
			const { id, expectedCardWithFile } = await setup();

			await publishJob(amqpConnection, id);

			const finishedJob = await waitForStatus(em, id, BoardImportJobStatus.FINISHED);
			expect(finishedJob.plan?.columns[2].cards[0].elements).toEqual(expectedCardWithFile);
		});

		it('should request the uploaded links except images and PDFs and the files from the source and send the files to the file storage', async () => {
			const { id, expectedFiles, expectedPlayerLinks, expectedTeamTextUrl } = await setup();

			await publishJob(amqpConnection, id);

			await waitForStatus(em, id, BoardImportJobStatus.FINISHED);
			expect(sourceHttpClient.request).not.toHaveBeenCalled();
			expect(sourceHttpClient.requestFilePage.mock.calls.map(([request]) => request.url)).toEqual([
				...expectedPlayerLinks,
				expectedTeamTextUrl,
			]);
			expect(sourceHttpClient.requestFile.mock.calls.map(([request]) => request.url)).toEqual(
				expectedFiles.map((file) => file.url)
			);
			expect(filesStorageClient.uploadStream.mock.calls.map(([, , , , , { name }]) => name)).toEqual(
				expectedFiles.map((file) => file.name)
			);
		});

		it('should permit the worker to load each file from the hosts of Edumaps', async () => {
			const { expectedFiles } = await setup();

			const result = expectedFiles.map((file) =>
				sourceService.isFileLinkOfSource(file.url, BOARD_IMPORT_EDUMAPS_SOURCE_TYPE)
			);

			expect(result).toEqual(expectedFiles.map(() => true));
		});

		const findNotedElements = (job: BoardImportJobEntity, type: BoardImportNoteType) => {
			const elements = (job.plan?.notes ?? [])
				.filter((note) => note.type === type)
				.map(({ cardTitle, elementType, elementKind }) => {
					return { cardTitle, elementType, ...(elementKind !== undefined && { elementKind }) };
				});

			return elements;
		};

		it('should plan the H5P file only as a file element before the text of the box and store a note for each H5P file', async () => {
			const { id, expectedH5pElements, expectedH5pNotes } = await setup();

			await publishJob(amqpConnection, id);

			const finishedJob = await waitForStatus(em, id, BoardImportJobStatus.FINISHED);
			expect(finishedJob.plan?.columns[1].cards[3].elements).toEqual(expectedH5pElements);
			expect(finishedJob.checkpoints?.[1].notes).toEqual(expectedH5pNotes);
		});

		it('should leave out the file without a player and the countdown with an import note', async () => {
			const { id, expectedLeftOutElements } = await setup();

			await publishJob(amqpConnection, id);

			const finishedJob = await waitForStatus(em, id, BoardImportJobStatus.FINISHED);
			const leftOutElements = findNotedElements(finishedJob, BoardImportNoteType.ELEMENT_LEFT_OUT);
			expect(leftOutElements).toEqual(expectedLeftOutElements);
		});

		it('should simplify the poll and the checklist with an import note', async () => {
			const { id, expectedSimplifiedElements } = await setup();

			await publishJob(amqpConnection, id);

			const finishedJob = await waitForStatus(em, id, BoardImportJobStatus.FINISHED);
			const simplifiedElements = findNotedElements(finishedJob, BoardImportNoteType.ELEMENT_SIMPLIFIED);
			expect(simplifiedElements).toEqual(expectedSimplifiedElements);
		});

		it('should create a collaborative text editor with the text of the team text', async () => {
			const { id, expectedTeamText, expectedTeamTextUrl } = await setup();

			await publishJob(amqpConnection, id);

			await waitForStatus(em, id, BoardImportJobStatus.FINISHED);
			expect(columnClient.createCard).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
				requiredEmptyElements: [ContentElementType.COLLABORATIVE_TEXT_EDITOR, ContentElementType.RICH_TEXT],
			});
			expect(sourceHttpClient.requestFilePage).toHaveBeenCalledWith(
				expect.objectContaining({ url: expectedTeamTextUrl })
			);
			expect(cardClient.updateCardElement).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
				data: { type: ContentElementType.COLLABORATIVE_TEXT_EDITOR, content: { html: expectedTeamText } },
			});
		});

		it('should not store the text of the team text in the job', async () => {
			const { id, expectedTeamText } = await setup();

			await publishJob(amqpConnection, id);

			const finishedJob = await waitForStatus(em, id, BoardImportJobStatus.FINISHED);
			expect(cardClient.updateCardElement).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
				data: { type: ContentElementType.COLLABORATIVE_TEXT_EDITOR, content: { html: expectedTeamText } },
			});
			expect(JSON.stringify(finishedJob)).not.toContain(expectedTeamText);
		});

		it('should not store the content in the plan of the job', async () => {
			const { id } = await setup();

			await publishJob(amqpConnection, id);

			const finishedJob = await waitForStatus(em, id, BoardImportJobStatus.FINISHED);
			expect(JSON.stringify(finishedJob.plan)).not.toContain('formatversion');
		});
	});

	describe('when the source of the job is not readable', () => {
		const setup = async () => {
			const { teacherUser, teacherAccount } = UserAndAccountTestFactory.buildTeacher();
			const entity = boardImportJobEntityFactory.build({ userId: new ObjectId(teacherUser.id), link, sourceType });
			await em.persist([teacherUser, teacherAccount, entity]).flush();
			em.clear();
			mockSource('board-not-readable.json');

			const attempts = 1;

			return { id: entity.id, attempts };
		};

		it('should set the job to failed on the first attempt and create no board', async () => {
			const { id, attempts } = await setup();

			await publishJob(amqpConnection, id);

			const failedJob = await waitForStatus(em, id, BoardImportJobStatus.FAILED);
			expect(failedJob.attempts).toEqual(attempts);
			expect(failedJob.failureReason).toEqual(BoardImportJobLogReason.SOURCE_NOT_READABLE);
			expect(failedJob.boardId).toBeUndefined();
			expect(boardsClient.createBoard).not.toHaveBeenCalled();
		});
	});

	describe('when the app is created', () => {
		it('should contain the reader of TaskCards', () => {
			const reader = app.get(BoardImportSourceReaderRegistryService).findByType(sourceType);

			expect(reader).toBeDefined();
		});

		it('should contain the reader of Edumaps', () => {
			const reader = app.get(BoardImportSourceReaderRegistryService).findByType(BOARD_IMPORT_EDUMAPS_SOURCE_TYPE);

			expect(reader).toBeDefined();
		});

		it('should contain the reader of Padlet', () => {
			const reader = app.get(BoardImportSourceReaderRegistryService).findByType(BOARD_IMPORT_PADLET_SOURCE_TYPE);

			expect(reader).toBeDefined();
		});
	});

	describe('when no reader is registered for the source of the job', () => {
		const setup = async () => {
			const entity = boardImportJobEntityFactory.build({ sourceType: 'removed-source' });
			await em.persist(entity).flush();
			em.clear();

			const attempts = 1;

			return { id: entity.id, attempts };
		};

		it('should set the job to failed on the first attempt and create no board', async () => {
			const { id, attempts } = await setup();

			await publishJob(amqpConnection, id);

			const failedJob = await waitForStatus(em, id, BoardImportJobStatus.FAILED);
			expect(failedJob.attempts).toEqual(attempts);
			expect(boardsClient.createBoard).not.toHaveBeenCalled();
		});
	});

	describe('when the user of the job does not exist', () => {
		const setup = async () => {
			const entity = boardImportJobEntityFactory.build({ link, sourceType });
			await em.persist(entity).flush();
			em.clear();
			mockSource('board-pinboard.json');

			const attempts = 1;

			return { id: entity.id, attempts };
		};

		it('should set the job to failed on the first attempt and create no board', async () => {
			const { id, attempts } = await setup();

			await publishJob(amqpConnection, id);

			const failedJob = await waitForStatus(em, id, BoardImportJobStatus.FAILED);
			expect(failedJob.attempts).toEqual(attempts);
			expect(boardsClient.createBoard).not.toHaveBeenCalled();
		});
	});
});
