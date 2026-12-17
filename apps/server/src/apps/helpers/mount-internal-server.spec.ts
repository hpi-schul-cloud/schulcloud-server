import { createMock } from '@golevelup/ts-jest';
import { JWT_WHITELIST_VALKEY_CLIENT } from '@infra/jwt-whitelist';
import { type StorageClient } from '@infra/valkey-client';
import { DatabaseModule } from '@infra/database';
import { Test } from '@nestjs/testing';
import express from 'express';
import request from 'supertest';
import { mountInternalServer } from './mount-internal-server';

describe(mountInternalServer.name, () => {
	it('checks the application client without registering MongoDB for session-only services', async () => {
		const client = createMock<StorageClient>();
		const app = await Test.createTestingModule({
			providers: [{ provide: JWT_WHITELIST_VALKEY_CLIENT, useValue: client }],
		}).compile();
		const root = express();
		const registerDatabase = jest.spyOn(DatabaseModule, 'register');
		const internal = await mountInternalServer(root, app, { withMongoDB: false });
		try {
			expect(registerDatabase).not.toHaveBeenCalled();
			const response = await request(root).get('/internal/health').expect(200);
			expect(response.body).toHaveProperty(['checks', 'sessionStorage:operationTime']);
			expect(response.body).not.toHaveProperty(['checks', 'mongoDB:upsertOperationTime']);
			expect(client.set).toHaveBeenCalledTimes(1);
			expect(client.del).toHaveBeenCalledTimes(1);

			client.set.mockRejectedValueOnce(new Error('Valkey unavailable'));
			await request(root).get('/internal/health').expect(500);
		} finally {
			registerDatabase.mockRestore();
			await internal.close();
			await app.close();
		}
	});
});
