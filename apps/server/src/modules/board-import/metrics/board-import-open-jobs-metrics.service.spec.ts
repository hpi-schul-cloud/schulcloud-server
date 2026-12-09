import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { Logger } from '@infra/logger';
import { Test, type TestingModule } from '@nestjs/testing';
import { MongoMemoryDatabaseModule } from '@testing/database';
import { register } from 'prom-client';
import { BOARD_IMPORT_CONFIG_TOKEN, BoardImportConfig } from '../board-import.config';
import { BOARD_IMPORT_JOB_REPO, type BoardImportJobRepo, type BoardImportSourceDefinition } from '../domain/interface';
import { BoardImportSourceRegistryService } from '../domain/service/board-import-source-registry.service';
import { type BoardImportJobCount, BoardImportJobStatus } from '../domain/type';
import { BoardImportJobEntity } from '../repo/entity';
import {
	BOARD_IMPORT_COUNT_TIMEOUT_IN_MS,
	BoardImportOpenJobsMetricsService,
} from './board-import-open-jobs-metrics.service';

describe(BoardImportOpenJobsMetricsService.name, () => {
	let module: TestingModule;
	let repo: DeepMocked<BoardImportJobRepo>;
	let registry: DeepMocked<BoardImportSourceRegistryService>;
	let logger: DeepMocked<Logger>;
	let config: BoardImportConfig;

	beforeAll(async () => {
		module = await Test.createTestingModule({
			// RequestContext needs a real MikroORM instance.
			imports: [MongoMemoryDatabaseModule.forRoot({ entities: [BoardImportJobEntity] })],
			providers: [
				BoardImportOpenJobsMetricsService,
				{
					provide: BOARD_IMPORT_JOB_REPO,
					useValue: createMock<BoardImportJobRepo>(),
				},
				{
					provide: BOARD_IMPORT_CONFIG_TOKEN,
					useValue: new BoardImportConfig(),
				},
				{
					provide: BoardImportSourceRegistryService,
					useValue: createMock<BoardImportSourceRegistryService>(),
				},
				{
					provide: Logger,
					useValue: createMock<Logger>(),
				},
			],
		}).compile();

		repo = module.get(BOARD_IMPORT_JOB_REPO);
		registry = module.get(BoardImportSourceRegistryService);
		logger = module.get(Logger);
		config = module.get(BOARD_IMPORT_CONFIG_TOKEN);
	});

	afterAll(async () => {
		await module.close();
		register.clear();
	});

	afterEach(() => {
		jest.resetAllMocks();
		jest.useRealTimers();
	});

	const getValues = async (name: string): Promise<{ labels: object; value: number }[]> => {
		const metrics = await register.getMetricsAsJSON();
		const metric = metrics.find((entry) => entry.name === name);
		const values = (metric?.values ?? []).map(({ labels, value }) => {
			return { labels, value };
		});

		return values;
	};

	const setupSources = () => {
		const sourceType = 'first-source';
		const otherSourceType = 'second-source';
		const definitions = [sourceType, otherSourceType].map((type) => createMock<BoardImportSourceDefinition>({ type }));
		// A scrape collects the two gauges, and each gauge reads the sources.
		registry.getAll.mockReturnValueOnce(definitions).mockReturnValueOnce(definitions);

		return { sourceType, otherSourceType };
	};

	// A scrape collects the two gauges. The call with a start time is the one of the overdue jobs.
	const mockCounts = (results: {
		open?: BoardImportJobCount[] | Error | 'no-answer';
		overdue?: BoardImportJobCount[] | Error;
	}): void => {
		const countJobs: BoardImportJobRepo['countJobs'] = (_statuses, _maxTimeInMs, startedBefore) => {
			const result = (startedBefore ? results.overdue : results.open) ?? [];
			let promise: Promise<BoardImportJobCount[]>;
			if (result === 'no-answer') {
				promise = new Promise(() => undefined);
			} else {
				promise = result instanceof Error ? Promise.reject(result) : Promise.resolve(result);
			}

			return promise;
		};
		repo.countJobs.mockImplementationOnce(countJobs).mockImplementationOnce(countJobs);
	};

	describe('the gauge of the open jobs', () => {
		const metricName = 'sc_board_import_open_jobs';

		describe('when one source has open jobs', () => {
			const setup = () => {
				const { sourceType, otherSourceType } = setupSources();
				const count = 3;
				const waiting = BoardImportJobStatus.WAITING;
				const running = BoardImportJobStatus.RUNNING;

				mockCounts({ open: [{ sourceType, status: waiting, count }] });

				const expectedValues = [
					{ labels: { import_source: sourceType, status: waiting }, value: count },
					{ labels: { import_source: sourceType, status: running }, value: 0 },
					{ labels: { import_source: otherSourceType, status: waiting }, value: 0 },
					{ labels: { import_source: otherSourceType, status: running }, value: 0 },
				];

				return { expectedValues, statuses: [waiting, running] };
			};

			it('should count the waiting and the running jobs', async () => {
				const { statuses } = setup();

				await getValues(metricName);

				expect(repo.countJobs).toHaveBeenCalledWith(statuses, BOARD_IMPORT_COUNT_TIMEOUT_IN_MS, undefined);
			});

			it('should give the count of each source and status, and 0 without jobs', async () => {
				const { expectedValues } = setup();

				const values = await getValues(metricName);

				expect(values).toHaveLength(expectedValues.length);
				expect(values).toEqual(expect.arrayContaining(expectedValues));
			});
		});

		describe('when the database gives an error', () => {
			const setup = () => {
				setupSources();
				mockCounts({ open: new Error('no connection') });
			};

			it('should give no values and log a warning', async () => {
				setup();

				const values = await getValues(metricName);

				expect(values).toEqual([]);
				expect(logger.warning).toHaveBeenCalledWith('Board import jobs not counted');
			});
		});

		describe('when the database does not answer in time', () => {
			const setup = () => {
				jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
				setupSources();
				mockCounts({ open: 'no-answer' });
			};

			it('should give no values and log a warning', async () => {
				setup();

				const valuesPromise = getValues(metricName);
				await jest.advanceTimersByTimeAsync(BOARD_IMPORT_COUNT_TIMEOUT_IN_MS);
				const values = await valuesPromise;

				expect(values).toEqual([]);
				expect(logger.warning).toHaveBeenCalledWith('Board import jobs not counted');
			});
		});
	});

	describe('the gauge of the overdue jobs', () => {
		const metricName = 'sc_board_import_overdue_jobs';

		describe('when one source has overdue jobs', () => {
			const setup = () => {
				const now = new Date('2026-01-01T01:00:00.000Z');
				jest.useFakeTimers({ now, doNotFake: ['nextTick', 'setImmediate'] });

				const { sourceType, otherSourceType } = setupSources();
				const count = 2;
				const status = BoardImportJobStatus.RUNNING;
				const startedBefore = new Date(now.getTime() - config.jobMaxDurationInMinutes * 60 * 1000);

				mockCounts({ overdue: [{ sourceType, status, count }] });

				const expectedValues = [
					{ labels: { import_source: sourceType }, value: count },
					{ labels: { import_source: otherSourceType }, value: 0 },
				];

				return { expectedValues, status, startedBefore };
			};

			it('should count the running jobs that started before the maximum duration', async () => {
				const { status, startedBefore } = setup();

				await getValues(metricName);

				expect(repo.countJobs).toHaveBeenCalledWith([status], BOARD_IMPORT_COUNT_TIMEOUT_IN_MS, startedBefore);
			});

			it('should give the count of each source, and 0 without jobs', async () => {
				const { expectedValues } = setup();

				const values = await getValues(metricName);

				expect(values).toHaveLength(expectedValues.length);
				expect(values).toEqual(expect.arrayContaining(expectedValues));
			});
		});

		describe('when the database gives an error', () => {
			const setup = () => {
				setupSources();
				mockCounts({ overdue: new Error('no connection') });
			};

			it('should give no values and log a warning', async () => {
				setup();

				const values = await getValues(metricName);

				expect(values).toEqual([]);
				expect(logger.warning).toHaveBeenCalledWith('Board import jobs not counted');
			});
		});
	});
});
