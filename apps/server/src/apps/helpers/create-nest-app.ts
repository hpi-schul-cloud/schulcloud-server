import { LegacyLogger } from '@infra/logger';
import { type INestApplication, type NestApplicationOptions } from '@nestjs/common';
import { type AbstractHttpAdapter, NestFactory } from '@nestjs/core';

type EntryModule = Parameters<typeof NestFactory.create>[0];

// The helper sets both itself, so that no app can turn the JSON startup logs off by accident.
type CreateNestAppOptions = Omit<NestApplicationOptions, 'bufferLogs' | 'logger'>;

/**
 * Creates a Nest app that writes all of Nest's own log lines through the LegacyLogger, i.e. as one-line JSON.
 * That includes the lines Nest writes while it creates the app.
 *
 * Every app in apps/server/src/apps has to use this helper, ESLint forbids a direct NestFactory.create there.
 * The module has to contain the LoggerModule, directly or through one of its imports.
 */
export const createNestApp = async <T extends INestApplication = INestApplication>(
	module: EntryModule,
	httpAdapter?: AbstractHttpAdapter,
	options: CreateNestAppOptions = {}
): Promise<T> => {
	// Without the buffer, Nest's default logger prints the startup lines as plain text before our logger is set.
	const appOptions: NestApplicationOptions = { ...options, bufferLogs: true };
	const nestApp = httpAdapter
		? await NestFactory.create<T>(module, httpAdapter, appOptions)
		: await NestFactory.create<T>(module, appOptions);

	nestApp.useLogger(await nestApp.resolve(LegacyLogger));
	// Nest only flushes the buffered lines in app.listen(), which most of our apps never call.
	nestApp.flushLogs();

	return nestApp;
};
