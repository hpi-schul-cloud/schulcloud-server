import { ObjectId } from '@mikro-orm/mongodb';
import { Test, type TestingModule } from '@nestjs/testing';
import { BOARD_IMPORT_SOURCE_CHECK_CONFIG_TOKEN, BoardImportSourceCheckConfig } from '../../board-import.config';
import { BoardImportSourceCheckLimitReachedLoggableException } from '../error';
import { BoardImportSourceCheckLimitService } from './board-import-source-check-limit.service';

describe(BoardImportSourceCheckLimitService.name, () => {
	let module: TestingModule;
	let config: BoardImportSourceCheckConfig;

	beforeAll(async () => {
		config = new BoardImportSourceCheckConfig();
		config.maxChecksPerUser = 3;
		config.limitWindowInSeconds = 60;
		config.maxParallelChecksPerUser = 2;

		module = await Test.createTestingModule({
			providers: [
				BoardImportSourceCheckLimitService,
				{ provide: BOARD_IMPORT_SOURCE_CHECK_CONFIG_TOKEN, useValue: config },
			],
		}).compile();
	});

	afterAll(async () => {
		await module.close();
	});

	afterEach(() => {
		jest.useRealTimers();
	});

	const setup = () => {
		jest.useFakeTimers();
		const service = new BoardImportSourceCheckLimitService(config);
		const userId = new ObjectId().toHexString();
		const otherUserId = new ObjectId().toHexString();
		const runCheck = (id: string): void => service.startCheck(id)();
		const startParallelChecks = (id: string): (() => void)[] =>
			Array.from({ length: config.maxParallelChecksPerUser }, () => service.startCheck(id));

		return { service, userId, otherUserId, runCheck, startParallelChecks };
	};

	describe('startCheck', () => {
		describe('when the user checked fewer sources than the limit in the window', () => {
			it('should permit the configured number of checks in the window', () => {
				const { userId, runCheck } = setup();

				const checks = Array.from({ length: config.maxChecksPerUser }, () => () => runCheck(userId));

				checks.forEach((check) => expect(check).not.toThrow());
			});
		});

		describe('when the user reached the limit in the window', () => {
			it('should throw BoardImportSourceCheckLimitReachedLoggableException for the next check', () => {
				const { userId, runCheck } = setup();
				for (let i = 0; i < config.maxChecksPerUser; i += 1) {
					runCheck(userId);
				}

				expect(() => runCheck(userId)).toThrow(BoardImportSourceCheckLimitReachedLoggableException);
			});
		});

		describe('when the window is over', () => {
			it('should permit a check again when the window is over', () => {
				const { userId, runCheck } = setup();
				for (let i = 0; i < config.maxChecksPerUser; i += 1) {
					runCheck(userId);
				}

				jest.advanceTimersByTime(config.limitWindowInSeconds * 1000);

				expect(() => runCheck(userId)).not.toThrow();
			});
		});

		describe('when another user reached the limit', () => {
			it('should count each user separately', () => {
				const { userId, otherUserId, runCheck } = setup();
				for (let i = 0; i < config.maxChecksPerUser; i += 1) {
					runCheck(userId);
				}

				expect(() => runCheck(otherUserId)).not.toThrow();
			});
		});

		describe('when windows of other users are over', () => {
			it('should remove the entries of windows that are over', () => {
				const { service, userId, otherUserId, runCheck } = setup();
				runCheck(userId);

				jest.advanceTimersByTime(config.limitWindowInSeconds * 1000);
				runCheck(otherUserId);

				const windows = Reflect.get(service, 'windows') as Map<string, unknown>;
				expect([...windows.keys()]).toEqual([otherUserId]);
			});
		});

		describe('when the maximum number of checks of the user run', () => {
			it('should throw BoardImportSourceCheckLimitReachedLoggableException for the next check', () => {
				const { service, userId, startParallelChecks } = setup();
				startParallelChecks(userId);

				expect(() => service.startCheck(userId)).toThrow(BoardImportSourceCheckLimitReachedLoggableException);
			});

			it('should permit a check of another user', () => {
				const { service, userId, otherUserId, startParallelChecks } = setup();
				startParallelChecks(userId);

				expect(() => service.startCheck(otherUserId)).not.toThrow();
			});

			it('should not count the rejected check in the window', () => {
				const { service, userId, startParallelChecks } = setup();
				const endChecks = startParallelChecks(userId);
				expect(() => service.startCheck(userId)).toThrow();
				endChecks.forEach((endCheck) => endCheck());

				const windows = Reflect.get(service, 'windows') as Map<string, { count: number }>;
				expect(windows.get(userId)?.count).toEqual(config.maxParallelChecksPerUser);
			});
		});

		describe('when a running check of the user ended', () => {
			it('should permit the next check', () => {
				const { service, userId, startParallelChecks } = setup();
				const [endCheck] = startParallelChecks(userId);

				endCheck();

				expect(() => service.startCheck(userId)).not.toThrow();
			});

			it('should keep no entry when all checks of the user ended', () => {
				const { service, userId, startParallelChecks } = setup();
				const endChecks = startParallelChecks(userId);

				endChecks.forEach((endCheck) => endCheck());

				const runningChecks = Reflect.get(service, 'runningChecks') as Map<string, number>;
				expect(runningChecks.size).toEqual(0);
			});
		});
	});
});
