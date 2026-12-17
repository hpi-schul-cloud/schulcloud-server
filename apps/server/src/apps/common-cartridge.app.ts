/* istanbul ignore file */

import { createRequestLoggerMiddleware, Logger, LOGGER_CONFIG_TOKEN, type LoggerConfig } from '@infra/logger';
import { CommonCartridgeApiModule } from '@modules/common-cartridge/common-cartridge-api.app.module';
import { ExpressAdapter } from '@nestjs/platform-express';
import express from 'express';
import { install as sourceMapInstall } from 'source-map-support';
import { AppStartLoggable, createNestApp, enableOpenApiDocs } from './helpers';
import { mountInternalServer } from './helpers/mount-internal-server';
import { createMetricsServer } from './helpers/metrics.server';

async function bootstrap(): Promise<void> {
	sourceMapInstall();

	const nestExpress = express();
	const nestExpressAdapter = new ExpressAdapter(nestExpress);
	const nestApp = await createNestApp(CommonCartridgeApiModule, nestExpressAdapter);
	enableOpenApiDocs(nestApp, 'docs');

	await createMetricsServer(nestApp, 'Common Cartridge Server App');

	await nestApp.init();

	const rootExpress = express();
	const logger = await nestApp.resolve(Logger);
	const loggerConfig = await nestApp.resolve<LoggerConfig>(LOGGER_CONFIG_TOKEN);
	nestApp.use(createRequestLoggerMiddleware(loggerConfig));
	const basePath = '/api/v3';
	const port = 3350;

	await mountInternalServer(rootExpress, nestApp, { withMongoDB: true });
	rootExpress.use(basePath, nestExpress);
	rootExpress.listen(port, () => {
		logger.info(
			new AppStartLoggable({
				appName: 'course export & import service',
				port,
			})
		);
	});
}
void bootstrap();
