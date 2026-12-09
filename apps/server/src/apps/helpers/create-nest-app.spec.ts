import { LegacyLogger, LoggerModule } from '@infra/logger';
import { type INestApplication, Logger as NestLogger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ExpressAdapter } from '@nestjs/platform-express';
import express from 'express';
import { createNestApp } from './create-nest-app';

@Module({ imports: [LoggerModule] })
class TestAppModule {}

describe('createNestApp', () => {
	let app: INestApplication | undefined;

	afterEach(async () => {
		await app?.close();
		app = undefined;
		jest.restoreAllMocks();
	});

	describe('when an app is created', () => {
		const setup = () => {
			const legacyLoggerSpy = jest.spyOn(LegacyLogger.prototype, 'log');
			const stdoutSpy = jest.spyOn(process.stdout, 'write');

			return { legacyLoggerSpy, stdoutSpy };
		};

		it("should write Nest's startup lines through the LegacyLogger", async () => {
			const { legacyLoggerSpy } = setup();

			app = await createNestApp(TestAppModule);

			expect(legacyLoggerSpy).toHaveBeenCalledWith('Starting Nest application...', 'NestFactory');
		});

		it("should not print anything with Nest's default logger", async () => {
			const { stdoutSpy } = setup();

			app = await createNestApp(TestAppModule);

			const defaultLoggerLines = stdoutSpy.mock.calls.filter(([chunk]) => String(chunk).includes('[Nest]'));
			expect(defaultLoggerLines).toEqual([]);
		});

		it('should not hold back lines that are logged afterwards', async () => {
			const { legacyLoggerSpy } = setup();
			app = await createNestApp(TestAppModule);

			new NestLogger('SomeContext').log('logged after the start');

			expect(legacyLoggerSpy).toHaveBeenCalledWith('logged after the start', 'SomeContext');
		});
	});

	describe('when an http adapter and options are passed', () => {
		const setup = () => {
			const createSpy = jest.spyOn(NestFactory, 'create');
			const httpAdapter = new ExpressAdapter(express());

			return { createSpy, httpAdapter };
		};

		it('should pass them on and switch on the log buffer', async () => {
			const { createSpy, httpAdapter } = setup();

			app = await createNestApp(TestAppModule, httpAdapter, { cors: true });

			expect(createSpy).toHaveBeenCalledWith(TestAppModule, httpAdapter, { cors: true, bufferLogs: true });
		});
	});

	describe('when no http adapter is passed', () => {
		it('should create the app with the log buffer only', async () => {
			const createSpy = jest.spyOn(NestFactory, 'create');

			app = await createNestApp(TestAppModule);

			expect(createSpy).toHaveBeenCalledWith(TestAppModule, { bufferLogs: true });
		});
	});
});
