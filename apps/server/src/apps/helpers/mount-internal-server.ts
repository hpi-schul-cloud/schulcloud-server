import { InternalServerModule } from '@modules/internal-server/internal-server.app.module';
import { type INestApplication, type INestApplicationContext } from '@nestjs/common';
import { ExpressAdapter } from '@nestjs/platform-express';
import express from 'express';
import { createNestApp } from './create-nest-app';

export const mountInternalServer = async (
	root: express.Express,
	app: INestApplicationContext,
	options: { withMongoDB: boolean }
): Promise<INestApplication> => {
	const internal = express();
	const server = await createNestApp(InternalServerModule.register(app, options), new ExpressAdapter(internal));
	await server.init();
	root.use('/internal', internal);
	return server;
};
