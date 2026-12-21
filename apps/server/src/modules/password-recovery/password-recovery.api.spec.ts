import { MailService } from '@infra/mail';
import { EntityManager } from '@mikro-orm/mongodb';
import { AccountEntity } from '@modules/account/repo';
import { schoolEntityFactory } from '@modules/school/testing';
import { ServerTestModule } from '@modules/server';
import { HttpStatus, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { cleanupCollections } from '@testing/cleanup-collections';
import { UserAndAccountTestFactory } from '@testing/factory/user-and-account.test.factory';
import bcrypt from 'bcryptjs';
import type { Server } from 'node:net';
import supertest from 'supertest';
import type { PasswordRecoveryRecord } from './password-recovery.repo';

describe('PasswordRecoveryController (API)', () => {
	let app: INestApplication;
	let em: EntityManager;
	const sendMail = jest.fn();
	const basePath = '/password-recovery';
	const password = 'NewPassword1!';

	const request = () => supertest(app.getHttpServer() as Server);
	const collection = () => em.getCollection<PasswordRecoveryRecord>('passwordrecoveries');

	beforeAll(async () => {
		const module = await Test.createTestingModule({ imports: [ServerTestModule] })
			.overrideProvider(MailService)
			.useValue({ send: sendMail })
			.compile();
		app = module.createNestApplication();
		await app.init();
		em = app.get(EntityManager);
	});

	beforeEach(async () => {
		await cleanupCollections(em);
		em.clear();
		sendMail.mockClear();
	});

	afterAll(async () => {
		await app?.close();
	});

	const createAccount = async () => {
		const school = schoolEntityFactory.buildWithId();
		const { studentUser, studentAccount } = UserAndAccountTestFactory.buildStudent({
			school,
			username: 'MixedCase@example.org',
			email: 'student@example.org',
		});
		await em.persist([school, studentUser, studentAccount]).flush();
		em.clear();
		return studentAccount;
	};

	const createLegacyToken = async (accountId: string, createdAt = new Date()) => {
		const token = 'legacy-token';
		await collection().insertOne({ account: accountId, token, changed: false, createdAt, updatedAt: createdAt });
		return token;
	};

	it('accepts a recovery request without JWT, persists the token and sends a fragment link', async () => {
		const account = await createAccount();
		await request().post(basePath).send({ username: account.username }).expect(HttpStatus.OK);
		const record = await collection().findOne({ account: account.id });
		expect(record).toEqual(expect.objectContaining({ changed: false, createdAt: expect.any(Date) }));
		expect(sendMail).toHaveBeenCalledWith(
			expect.objectContaining({
				recipients: ['student@example.org'],
				mail: expect.objectContaining({ plainTextContent: expect.stringContaining('#token=' + record?.token) }),
			})
		);
		await request()
			.post(basePath + '/validate')
			.send({ token: record?.token })
			.expect(HttpStatus.OK, { valid: true });

		await request().post(basePath).send({ username: account.username }).expect(HttpStatus.OK);
		await request()
			.post(basePath + '/validate')
			.send({ token: record?.token })
			.expect(HttpStatus.OK, { valid: false });
		const current = await collection().findOne({ account: account.id, changed: false });
		await request()
			.post(basePath + '/reset')
			.send({ token: current?.token, password })
			.expect(HttpStatus.NO_CONTENT);
		await request()
			.post(basePath + '/validate')
			.send({ token: current?.token })
			.expect(HttpStatus.OK, { valid: false });
	});

	it('accepts an unknown username without creating a token or sending mail', async () => {
		await request().post(basePath).send({ username: 'unknown@example.org' }).expect(HttpStatus.OK);
		expect(await collection().countDocuments()).toBe(0);
		expect(sendMail).not.toHaveBeenCalled();
	});

	it.each([
		['', {}],
		['', { username: '' }],
		['', { username: 42 }],
		['/validate', {}],
		['/validate', { token: '' }],
		['/validate', { token: 42 }],
		['/reset', { password }],
		['/reset', { token: 'token' }],
		['/reset', { token: 'token', password: 'weak' }],
		['/reset', { token: 'token', password: 42 }],
	])('rejects invalid DTOs at POST %s (%j)', async (path, body) => {
		await request()
			.post(basePath + path)
			.send(body)
			.expect(HttpStatus.BAD_REQUEST);
	});

	it('validates and consumes a legacy document exactly once without JWT', async () => {
		const account = await createAccount();
		const token = await createLegacyToken(account.id);
		await request()
			.get(basePath + '/' + token)
			.expect(HttpStatus.OK, { valid: true });
		await request()
			.post(basePath + '/validate')
			.send({ token })
			.expect(HttpStatus.OK, { valid: true });
		const responses = await Promise.all([
			request()
				.post(basePath + '/reset')
				.send({ token, password }),
			request()
				.post(basePath + '/reset')
				.send({ token, password }),
		]);
		expect(responses.map((response) => response.status).sort()).toEqual([
			HttpStatus.NO_CONTENT,
			HttpStatus.BAD_REQUEST,
		]);
		expect(await collection().findOne({ token })).toEqual(expect.objectContaining({ changed: true }));
		em.clear();
		const updatedAccount = await em.findOneOrFail(AccountEntity, account.id);
		await expect(bcrypt.compare(password, updatedAccount.password ?? '')).resolves.toBe(true);
		await request()
			.post(basePath + '/validate')
			.send({ token })
			.expect(HttpStatus.OK, { valid: false });
		await request()
			.post(basePath + '/reset')
			.send({ token, password: 'OtherPassword1!' })
			.expect(HttpStatus.BAD_REQUEST);
	});

	it('rejects an expired token without consuming it or changing the password', async () => {
		const account = await createAccount();
		const token = await createLegacyToken(account.id, new Date(Date.now() - 7 * 60 * 60 * 1000));
		await request()
			.post(basePath + '/validate')
			.send({ token })
			.expect(HttpStatus.OK, { valid: false });
		await request()
			.post(basePath + '/reset')
			.send({ token, password })
			.expect(HttpStatus.BAD_REQUEST);
		expect(await collection().findOne({ token })).toEqual(expect.objectContaining({ changed: false }));
		em.clear();
		expect((await em.findOneOrFail(AccountEntity, account.id)).password).toBe(account.password);
	});
});
