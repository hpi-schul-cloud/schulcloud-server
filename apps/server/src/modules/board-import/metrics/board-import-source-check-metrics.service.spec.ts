import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { Test, type TestingModule } from '@nestjs/testing';
import { register } from 'prom-client';
import { type BoardImportSourceDefinition } from '../domain/interface';
import { BoardImportSourceRegistryService } from '../domain/service/board-import-source-registry.service';
import { BoardImportSourceCheckStatus } from '../domain/type';
import { BoardImportSourceCheckMetricsService } from './board-import-source-check-metrics.service';

describe(BoardImportSourceCheckMetricsService.name, () => {
	let module: TestingModule;
	let service: BoardImportSourceCheckMetricsService;
	let registry: DeepMocked<BoardImportSourceRegistryService>;

	beforeAll(async () => {
		module = await Test.createTestingModule({
			providers: [
				BoardImportSourceCheckMetricsService,
				{ provide: BoardImportSourceRegistryService, useValue: createMock<BoardImportSourceRegistryService>() },
			],
		}).compile();

		service = module.get(BoardImportSourceCheckMetricsService);
		registry = module.get(BoardImportSourceRegistryService);
	});

	afterAll(async () => {
		await module.close();
	});

	afterEach(() => {
		register.resetMetrics();
		jest.resetAllMocks();
	});

	const getChecks = async (): Promise<{ labels: object; value: number }[]> => {
		const { values } = await BoardImportSourceCheckMetricsService.checksCounter.get();

		const checks = values.map(({ labels, value }) => {
			return { labels, value };
		});

		return checks;
	};

	describe('onModuleInit', () => {
		it('should set the series of each source and status to 0', async () => {
			const source = 'first-source';
			registry.getAll.mockReturnValueOnce([createMock<BoardImportSourceDefinition>({ type: source })]);

			service.onModuleInit();

			const checks = await getChecks();
			expect(checks).toHaveLength(Object.values(BoardImportSourceCheckStatus).length);
			expect(checks).toContainEqual({
				labels: { import_source: source, status: BoardImportSourceCheckStatus.READABLE },
				value: 0,
			});
		});
	});

	describe('countCheck', () => {
		it('should count the check with the source and the status', async () => {
			service.countCheck('first-source', BoardImportSourceCheckStatus.NOT_CHECKED, 1500);

			const checks = await getChecks();
			expect(checks).toEqual([
				{ labels: { import_source: 'first-source', status: BoardImportSourceCheckStatus.NOT_CHECKED }, value: 1 },
			]);
		});

		it('should observe the duration in seconds', async () => {
			service.countCheck('first-source', BoardImportSourceCheckStatus.READABLE, 1500);

			const { values } = await BoardImportSourceCheckMetricsService.checkDurationHistogram.get();
			const sum = values.find((entry) => entry.metricName === 'sc_board_import_source_check_duration_seconds_sum');
			expect(sum?.value).toEqual(1.5);
		});
	});

	describe('countStatus', () => {
		it('should count the status with the source', async () => {
			service.countStatus('first-source', BoardImportSourceCheckStatus.FILE_REQUIRED);

			const checks = await getChecks();
			expect(checks).toEqual([
				{ labels: { import_source: 'first-source', status: BoardImportSourceCheckStatus.FILE_REQUIRED }, value: 1 },
			]);
		});

		it('should observe no duration', async () => {
			service.countStatus('first-source', BoardImportSourceCheckStatus.FILE_REQUIRED);

			const { values } = await BoardImportSourceCheckMetricsService.checkDurationHistogram.get();
			const count = values.find((entry) => entry.metricName === 'sc_board_import_source_check_duration_seconds_count');
			expect(count).toBeUndefined();
		});
	});
});
