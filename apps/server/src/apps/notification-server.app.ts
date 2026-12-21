/* istanbul ignore file */

// register source-map-support for debugging
import { install as sourceMapInstall } from 'source-map-support';

// application imports
import { createRequestLoggerMiddleware, LOGGER_CONFIG_TOKEN, type LoggerConfig } from '@infra/logger';
import { NotificationServerModule } from '@modules/notification/notification-server.app.module';
import { ExpressAdapter } from '@nestjs/platform-express';
import { type SwaggerDocumentOptions } from '@nestjs/swagger';
import express from 'express';
import { createNestApp, enableOpenApiDocs } from './helpers';
import { mountInternalServer } from './helpers/mount-internal-server';
import { createMetricsServer } from './helpers/metrics.server';

async function bootstrap(): Promise<void> {
	sourceMapInstall();

	const nestExpress = express();
	const nestExpressAdapter = new ExpressAdapter(nestExpress);
	const nestApp = await createNestApp(NotificationServerModule, nestExpressAdapter);
	nestApp.enableCors();

	const options: SwaggerDocumentOptions = {
		operationIdFactory: (_controllerKey: string, methodKey: string) => methodKey,
	};
	enableOpenApiDocs(nestApp, 'docs', options);
	const loggerConfig = await nestApp.resolve<LoggerConfig>(LOGGER_CONFIG_TOKEN);
	nestApp.use(createRequestLoggerMiddleware(loggerConfig));

	await createMetricsServer(nestApp, 'Notification Server App');

	await mountInternalServer(nestExpress, nestApp, { withMongoDB: true });
	await nestApp.init();

	const port = 3033;

	await nestApp.listen(port, () => {});

	console.log('##########################################');
	console.log(`### Start Notification Server          ###`);
	console.log(`### Port:      ${port}                 ###`);
	console.log('##########################################');
}
void bootstrap();
