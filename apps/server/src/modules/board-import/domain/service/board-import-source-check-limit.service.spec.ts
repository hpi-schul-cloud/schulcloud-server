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

		return { service, userId, otherUserId };
	};

	describe('checkLimit', () => {
		describe('when the user checked fewer sources than the limit in the window', () => {
			it('should permit the configured number of checks in the window', () => {
				const { service, userId } = setup();

				const checks = Array.from({ length: config.maxChecksPerUser }, () => () => service.checkLimit(userId));

				checks.forEach((check) => expect(check).not.toThrow());
			});
		});

		describe('when the user reached the limit in the window', () => {
			it('should throw BoardImportSourceCheckLimitReachedLoggableException for the next check', () => {
				const { service, userId } = setup();
				for (let i = 0; i < config.maxChecksPerUser; i += 1) {
					service.checkLimit(userId);
				}

				expect(() => service.checkLimit(userId)).toThrow(BoardImportSourceCheckLimitReachedLoggableException);
			});
		});

		describe('when the window is over', () => {
			it('should permit a check again when the window is over', () => {
				const { service, userId } = setup();
				for (let i = 0; i < config.maxChecksPerUser; i += 1) {
					service.checkLimit(userId);
				}

				jest.advanceTimersByTime(config.limitWindowInSeconds * 1000);

				expect(() => service.checkLimit(userId)).not.toThrow();
			});
		});

		describe('when another user reached the limit', () => {
			it('should count each user separately', () => {
				const { service, userId, otherUserId } = setup();
				for (let i = 0; i < config.maxChecksPerUser; i += 1) {
					service.checkLimit(userId);
				}

				expect(() => service.checkLimit(otherUserId)).not.toThrow();
			});
		});

		describe('when windows of other users are over', () => {
			it('should remove the entries of windows that are over', () => {
				const { service, userId, otherUserId } = setup();
				service.checkLimit(userId);

				jest.advanceTimersByTime(config.limitWindowInSeconds * 1000);
				service.checkLimit(otherUserId);

				const windows = Reflect.get(service, 'windows') as Map<string, unknown>;
				expect([...windows.keys()]).toEqual([otherUserId]);
			});
		});
	});
});
