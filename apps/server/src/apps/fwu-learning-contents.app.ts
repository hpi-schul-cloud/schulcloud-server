/* istanbul ignore file */

import { ExpressAdapter } from '@nestjs/platform-express';
import express from 'express';

// register source-map-support for debugging
import { install as sourceMapInstall } from 'source-map-support';

// application imports
import { createRequestLoggerMiddleware, LOGGER_CONFIG_TOKEN, type LoggerConfig } from '@infra/logger';
import { FwuLearningContentsModule } from '@modules/fwu-learning-contents/fwu-learning-contents.app.module';
import { createNestApp, enableOpenApiDocs } from './helpers';
import { mountInternalServer } from './helpers/mount-internal-server';

async function bootstrap(): Promise<void> {
	sourceMapInstall();

	// create the NestJS application on a separate express instance
	const nestExpress = express();

	const nestExpressAdapter = new ExpressAdapter(nestExpress);
	const nestApp = await createNestApp(FwuLearningContentsModule, nestExpressAdapter);

	// customize nest app settings
	nestApp.enableCors({ exposedHeaders: ['Content-Disposition'] });
	enableOpenApiDocs(nestApp, 'docs');
	const loggerConfig = await nestApp.resolve<LoggerConfig>(LOGGER_CONFIG_TOKEN);
	nestApp.use(createRequestLoggerMiddleware(loggerConfig));

	await nestApp.init();

	// mount instances
	const rootExpress = express();

	const port = 4446;
	const basePath = '/api/v3';

	// exposed alias mounts
	await mountInternalServer(rootExpress, nestApp, { withMongoDB: false });
	rootExpress.use(basePath, nestExpress);
	rootExpress.listen(port);

	console.log('##########################################');
	console.log(`### Start FWU Learning Contents Server ###`);
	console.log(`### Port:      ${port}                    ###`);
	console.log(`### Base path: ${basePath}                 ###`);
	console.log('##########################################');
}
void bootstrap();
