const { expect } = require('chai');
const express = require('express');
const http = require('http');
const jwt = require('jsonwebtoken');
const sinon = require('sinon');
const request = require('supertest');
const { PassThrough } = require('stream');
const util = require('util');
const winston = require('winston');
const { UnauthorizedException } = require('@nestjs/common');
const { ObjectId } = require('mongoose').Types;

const logger = require('../../src/logger');
const { getProductionFormat } = require('../../src/logger/utils');

const errorHandler = require('../../src/middleware/errorHandler');
const { ValidationError, AssertionError, BadRequest } = require('../../src/errors');
const { API_VALIDATION_ERROR_TYPE } = require('../../src/errors/commonErrorTypes');

const { isSecretDataKey } = errorHandler;

describe('errorHandler', () => {
	describe('isSecretDataKey', () => {
		// The fixed list used before the shared sensitive name rule; every entry must stay covered.
		const previousSecretDataKeys = [
			'headers',
			'password',
			'passwort',
			'new_password',
			'new-password',
			'oauth-password',
			'current-password',
			'passwort_1',
			'passwort_2',
			'password_1',
			'password_2',
			'password-1',
			'password-2',
			'password_verification',
			'password_control',
			'PASSWORD_HASH',
			'password_new',
			'accessToken',
			'ticket',
			'firstName',
			'lastName',
			'email',
			'birthday',
			'description',
			'gradeComment',
			'_csrf',
			'searchUserPassword',
			'authorization',
			'student-email',
			'toHash',
		];

		previousSecretDataKeys.forEach((key) => {
			it(`should still treat ${key} as secret`, () => {
				expect(isSecretDataKey(key)).to.equal(true);
				expect(isSecretDataKey(key.toUpperCase())).to.equal(true);
			});
		});

		['passwordHash', 'clientSecret', 'refresh_token', 'cookie', 'x-api-key', 'credentials', 'pin', 'userPin'].forEach(
			(key) => {
				it(`should treat ${key} as secret through the shared rule`, () => {
					expect(isSecretDataKey(key)).to.equal(true);
				});
			}
		);

		['_id', 'name', 'schoolId', 'pinned', 'spinner', 'mapping'].forEach((key) => {
			it(`should not treat ${key} as secret`, () => {
				expect(isSecretDataKey(key)).to.equal(false);
			});
		});
	});

	describe('when an error is handled', () => {
		const runErrorHandler = (error, req) => {
			const logged = [];
			const originalError = logger.error;
			logger.error = (...args) => logged.push(args);
			const response = {};
			const res = {
				status: (code) => {
					response.status = code;
					return res;
				},
				json: (body) => {
					response.body = body;
					return res;
				},
			};

			const nextErrors = [];
			try {
				let current = error;
				const middlewares = [];
				errorHandler({ use: (middleware) => middlewares.push(middleware) });
				middlewares.forEach((middleware) => {
					middleware(current, req, res, (err) => {
						nextErrors.push(err);
						current = err;
					});
				});
			} finally {
				logger.error = originalError;
			}

			expect(logged).to.have.lengthOf(1);

			return { entry: logged[0][0], response, nextErrors };
		};

		const createRequest = (body = {}) => ({ originalUrl: '/users', method: 'POST', headers: {}, body });

		it('should mask secrets in the log entry and keep other values', () => {
			const error = new Error('test');
			error.details = { userPin: '1234', nested: { clientSecret: 'abc', schoolId: 'school' } };
			const req = createRequest({
				passwordHash: 'hash',
				email: 'someone@example.com',
				forcePasswordChange: true,
				name: 'test',
			});

			const { entry } = runErrorHandler(error, req);

			expect(entry.data).to.deep.equal({
				passwordHash: '<secret>',
				email: 'som****@example.com',
				forcePasswordChange: true,
				name: 'test',
			});
			expect(entry.details).to.deep.equal({
				userPin: '<secret>',
				nested: { clientSecret: '<secret>', schoolId: 'school' },
			});
			expect(error.details).to.deep.equal({ userPin: '1234', nested: { clientSecret: 'abc', schoolId: 'school' } });
			expect(req.body.passwordHash).to.equal('hash');
		});

		it('should mask the password recovery token and the registration hash in the request body', () => {
			const req = createRequest({
				resetId: 'recovery-token',
				password: 'weak',
				importHash: 'import-hash',
				schoolId: 'school',
			});

			const { entry } = runErrorHandler(new Error('test'), req);

			expect(entry.data).to.deep.equal({
				resetId: '<secret>',
				password: '<secret>',
				importHash: '<secret>',
				schoolId: 'school',
			});
		});

		it('should mask an email-like password completely and keep email masking for email fields', () => {
			const req = createRequest({
				password: 'Sommer@2026.de',
				userPin: 'pin@example.org',
				email: 'someone@example.com',
				'student-email': 'student@example.com',
			});

			const { entry } = runErrorHandler(new Error('test'), req);

			expect(entry.data).to.deep.equal({
				password: '<secret>',
				userPin: '<secret>',
				email: 'som****@example.com',
				'student-email': 'stu****@example.com',
			});
		});

		it('should mask an axios config that is shared by error.config and error.response.config on both paths', () => {
			const config = {
				url: 'https://idp.example.org/token',
				auth: { username: 'client', password: 'real-password' },
				headers: { Authorization: 'Basic real-basic-credentials' },
			};
			const error = new Error('Request failed');
			error.isAxiosError = true;
			error.config = config;
			error.response = { status: 500, config, data: { message: 'failed' } };

			const { entry } = runErrorHandler(error, createRequest());

			expect(entry.config.auth).to.equal('<secret>');
			expect(entry.config.headers).to.equal('<secret>');
			expect(entry.response.config).to.equal(entry.config);
			const output = util.inspect(entry, { depth: 20 });
			expect(output).to.not.contain('real-password');
			expect(output).to.not.contain('real-basic-credentials');
			expect(config.auth.password).to.equal('real-password');
			expect(config.headers.Authorization).to.equal('Basic real-basic-credentials');
			expect(error.response.config).to.equal(config);
		});

		it('should leave the original error, request options and agents unchanged', () => {
			const agent = { sockets: { 'auth.example.org:443:': ['socket'] }, options: { keepAlive: true } };
			const options = { uri: 'https://auth.example.org/token', auth: { bearer: 'real-token' }, agent };
			const details = { accessToken: 'real-access-token', schoolId: 'school' };
			const error = new Error('Request failed');
			error.options = options;
			error.details = details;
			const wrapped = new Error('inner');
			wrapped.options = options;
			error.error = wrapped;
			const body = { password: 'real-password' };
			const req = createRequest(body);

			const { entry } = runErrorHandler(error, req);

			expect(entry.options.auth).to.equal('<secret>');
			expect(entry.options.agent.sockets['auth.example.org:443:']).to.equal('<secret>');
			expect(entry.details.accessToken).to.equal('<secret>');
			expect(entry.error).to.be.instanceOf(Error);
			expect(entry.error.message).to.equal('inner');
			expect(entry.error.options).to.equal(entry.options);
			expect(error.options).to.equal(options);
			expect(options.auth).to.deep.equal({ bearer: 'real-token' });
			expect(agent.sockets).to.deep.equal({ 'auth.example.org:443:': ['socket'] });
			expect(error.details).to.equal(details);
			expect(details.accessToken).to.equal('real-access-token');
			expect(error.error).to.equal(wrapped);
			expect(req.body).to.equal(body);
			expect(body.password).to.equal('real-password');
		});

		it('should keep objects without secrets as they are', () => {
			const context = { schoolId: 'school', createdAt: new Date(0) };
			const error = new Error('test');
			error.details = { context };

			const { entry } = runErrorHandler(error, createRequest());

			expect(entry.details.context).to.equal(context);
		});

		it('should mask circular objects', () => {
			const config = { clientSecret: 'real-client-secret' };
			config.self = config;
			const error = new Error('test');
			error.details = { config };

			const { entry } = runErrorHandler(error, createRequest());

			expect(entry.details.config.clientSecret).to.equal('<secret>');
			expect(entry.details.config.self).to.equal(entry.details.config);
			expect(config.clientSecret).to.equal('real-client-secret');
			expect(config.self).to.equal(config);
		});

		it('should replace values nested deeper than the depth limit', () => {
			const error = new Error('test');
			let nested = { password: 'real-password' };
			for (let level = 0; level < 15; level += 1) {
				nested = { nested };
			}
			error.details = nested;

			const { entry } = runErrorHandler(error, createRequest());

			const output = util.inspect(entry, { depth: null });
			expect(output).to.contain('<max level exceeded>');
			expect(output).to.not.contain('real-password');
		});

		it('should mask the validation errors in the response without changing the error', () => {
			const params = { password: { message: 'too weak', value: 'real-password' }, name: 'test' };
			const error = new ValidationError(API_VALIDATION_ERROR_TYPE, params);

			const { response } = runErrorHandler(error, createRequest());

			expect(response.status).to.equal(400);
			expect(response.body.validation_errors).to.deep.equal({ password: '<secret>', name: 'test' });
			expect(error.params).to.equal(params);
			expect(params.password.value).to.equal('real-password');
		});

		it('should mask the assertion errors in the response', () => {
			const params = { apiKey: 'real-api-key', field: 'schoolId' };
			const error = new AssertionError(params);

			const { response } = runErrorHandler(error, createRequest());

			expect(response.body.assertion_errors).to.deep.equal({ apiKey: '<secret>', field: 'schoolId' });
		});

		it('should log request, socket and other class instances only by their class name', () => {
			class ClientRequest {
				constructor() {
					this._header = 'POST /token HTTP/1.1\r\nAuthorization: Bearer secret123\r\n';
				}
			}
			const error = new Error('Request failed');
			error.request = new ClientRequest();
			error.details = { agent: new http.Agent(), url: 'https://idp.example.org/token' };

			const { entry } = runErrorHandler(error, createRequest());

			expect(entry.request).to.equal('[ClientRequest]');
			expect(entry.details).to.deep.equal({ agent: '[Agent]', url: 'https://idp.example.org/token' });
			expect(util.inspect(entry, { depth: null })).to.not.contain('secret123');
			expect(error.request).to.be.instanceOf(ClientRequest);
		});

		it('should log binary data by its size and keep dates and ObjectIds', () => {
			const createdAt = new Date(0);
			const id = new ObjectId();
			const error = new Error('test');
			error.details = { file: Buffer.from('data'), bytes: new Uint8Array(3), createdAt, id };

			const { entry } = runErrorHandler(error, createRequest());

			expect(entry.details).to.deep.equal({
				file: '[Binary 4 bytes]',
				bytes: '[Binary 3 bytes]',
				createdAt,
				id,
			});
			expect(JSON.stringify(entry.details.id)).to.equal(JSON.stringify(id.toHexString()));
		});

		it('should log a fallback entry and continue when masking fails', () => {
			const details = { password: 'real-password' };
			Object.defineProperty(details, 'broken', {
				enumerable: true,
				get: () => {
					throw new Error('getter failed');
				},
			});
			const error = new Error('test');
			error.details = details;

			const { entry, nextErrors } = runErrorHandler(error, createRequest());

			expect(entry).to.deep.equal({ name: 'Error', message: 'test', maskingFailed: true });
			expect(nextErrors[nextErrors.length - 1]).to.equal(error);
		});

		it('should return empty validation errors when masking the params fails', () => {
			const params = { password: 'real-password' };
			Object.defineProperty(params, 'broken', {
				enumerable: true,
				get: () => {
					throw new Error('getter failed');
				},
			});
			const error = new ValidationError(API_VALIDATION_ERROR_TYPE, params);

			const { response } = runErrorHandler(error, createRequest());

			expect(response.body.validation_errors).to.deep.equal({});
		});

		it('should log the ids from the jwt without the jwt and leave the header unchanged', () => {
			const token = jwt.sign({ accountId: 'account1', userId: 'user1' }, 'test-key');
			const req = { ...createRequest(), headers: { authorization: `Bearer ${token}` } };

			const { entry } = runErrorHandler(new Error('test'), req);

			expect(entry.user).to.deep.equal({ accountId: 'account1', userId: 'user1' });
			expect(JSON.stringify(entry)).not.to.include(token);
			expect(req.headers.authorization).to.equal(`Bearer ${token}`);
		});

		it('should write a log line without secrets through the feathers logger format', () => {
			const MESSAGE = Symbol.for('message');
			const error = new Error('test');
			const shared = { clientSecret: 'secretClientValue', schoolId: 'school' };
			error.details = { first: shared, second: shared, nested: { deeper: { password: 'secretPasswordValue' } } };
			error.details.self = error.details;
			const req = {
				...createRequest({ password: 'secretBodyPassword', name: 'test' }),
				originalUrl: '/passwordRecovery/secretRecoveryToken?page=2',
			};

			const { entry } = runErrorHandler(error, req);
			const output = getProductionFormat().transform({ level: 'error', ...entry })[MESSAGE];
			const line = JSON.parse(output);

			expect(line.maskingFailed).to.equal(undefined);
			['secretClientValue', 'secretPasswordValue', 'secretBodyPassword', 'secretRecoveryToken'].forEach((secret) =>
				expect(output).not.to.include(secret)
			);
			expect(line.url).to.equal('/passwordRecovery/***?page=2');
			expect(line.data.name).to.equal('test');
			expect(line.details.first.schoolId).to.equal('school');
			expect(req.originalUrl).to.equal('/passwordRecovery/secretRecoveryToken?page=2');
		});

		it('should mask the non-enumerable cause of a nested error', () => {
			const MESSAGE = Symbol.for('message');
			const cause = new Error('inner');
			cause.data = { email: 'someone@example.com', ticket: 'secretTicketValue', schoolId: 'school' };
			const nested = new Error('outer', { cause });
			const error = new Error('test');
			error.details = { nested };

			const { entry } = runErrorHandler(error, createRequest());
			const output = getProductionFormat().transform({ level: 'error', ...entry })[MESSAGE];
			const line = JSON.parse(output);

			expect(line.maskingFailed).to.equal(undefined);
			expect(output).not.to.include('someone@example.com');
			expect(output).not.to.include('secretTicketValue');
			expect(line.details.nested.cause.data).to.deep.equal({
				email: 'som****@example.com',
				ticket: '<secret>',
				schoolId: 'school',
			});
			expect(line.details.nested.cause.message).to.equal('inner');
			// The copy keeps the cause as the original has it: not enumerable.
			expect(Object.keys(entry.details.nested)).not.to.include('cause');
			expect(nested.cause).to.equal(cause);
			expect(cause.data).to.deep.equal({
				email: 'someone@example.com',
				ticket: 'secretTicketValue',
				schoolId: 'school',
			});
		});

		it('should not reuse a copy cut at the depth limit for a shallower path', () => {
			const shared = { password: 'real-password', inner: { value: 'kept' } };
			let chain = shared;
			for (let wrapper = 0; wrapper < 11; wrapper += 1) {
				chain = { nested: chain };
			}
			const error = new Error('test');
			error.deep = chain;
			error.shallow = shared;

			const { entry } = runErrorHandler(error, createRequest());

			expect(util.inspect(entry.deep, { depth: null })).to.contain('<max level exceeded>');
			expect(entry.shallow).to.deep.equal({ password: '<secret>', inner: { value: 'kept' } });
		});

		describe('when the logger writes the entry', () => {
			// A real winston logger with the production format: logger.error(entry) nests an entry without a message
			// text under "message", which only shows in the written line.
			const writeLogLine = (entry) =>
				new Promise((resolve) => {
					const stream = new PassThrough();
					stream.once('data', (chunk) => resolve(chunk.toString()));
					const productionLogger = winston.createLogger({
						levels: winston.config.syslog.levels,
						format: getProductionFormat(),
						transports: [new winston.transports.Stream({ stream })],
					});
					productionLogger.error(entry);
				});

			const handleAndWrite = async (error, req = createRequest()) => {
				const { entry } = runErrorHandler(error, req);
				const output = await writeLogLine(entry);

				return { output, line: JSON.parse(output) };
			};

			it('should write a feathers error as one flat line', async () => {
				const { line } = await handleAndWrite(new BadRequest('Invalid id'));

				expect(line).to.include({
					level: 'error',
					type: 'error',
					message: 'Invalid id',
					name: 'BadRequest',
					code: 400,
					className: 'bad-request',
					errorType: 'FeathersError',
					url: '/users',
					method: 'POST',
				});
				expect(line.user).to.deep.equal({ status: 'No jwt is set.' });
			});

			it('should write an application error as one flat line with the code of the response', async () => {
				const { line } = await handleAndWrite(new ValidationError(API_VALIDATION_ERROR_TYPE, { field: 'invalid' }));

				expect(line).to.include({
					level: 'error',
					type: 'error',
					message: API_VALIDATION_ERROR_TYPE.type,
					name: 'ValidationError',
					code: 400,
					url: '/users',
					method: 'POST',
				});
				expect(line.params).to.deep.equal({ field: 'invalid' });
			});

			it('should write a nest exception with the same fields as before', async () => {
				const { line } = await handleAndWrite(new UnauthorizedException('not allowed'));

				const { timestamp, ...fields } = line;
				expect(timestamp).to.be.a('string');
				expect(fields).to.deep.equal({
					level: 'error',
					type: 'error',
					message: 'not allowed',
					name: 'UnauthorizedException',
					status: 401,
					response: { message: 'not allowed', error: 'Unauthorized', statusCode: 401 },
					options: {},
					url: '/users',
					method: 'POST',
					data: {},
					user: { status: 'No jwt is set.' },
				});
			});

			it('should write the message and name of a built-in error', async () => {
				const { line } = await handleAndWrite(new TypeError('value is undefined'));

				expect(line).to.include({ message: 'value is undefined', name: 'TypeError', url: '/users', method: 'POST' });
			});

			[
				{ description: 'a text', error: 'something failed', message: 'something failed' },
				{ description: 'an error without a message', error: new Error(), message: 'Error' },
				{ description: 'a feathers error without a message', error: new BadRequest(), message: 'Error' },
			].forEach(({ description, error, message }) => {
				it(`should write a message text and a flat line for ${description}`, async () => {
					const { line } = await handleAndWrite(error);

					expect(line.message).to.equal(message);
					expect(line.url).to.equal('/users');
				});
			});

			it('should keep an object message as data and write a message text', async () => {
				const error = new Error('test');
				error.message = { reason: 'kept' };

				const { line } = await handleAndWrite(error);

				expect(line.message).to.equal('Error');
				expect(line.errorMessage).to.deep.equal({ reason: 'kept' });
			});

			it('should write the user as an object with and without a jwt', async () => {
				const token = jwt.sign({ accountId: 'account1', userId: 'user1' }, 'test-key');
				const withJwt = { ...createRequest(), headers: { authorization: `Bearer ${token}` } };
				const withBrokenJwt = { ...createRequest(), headers: { authorization: 'Bearer broken' } };

				const { line: decoded } = await handleAndWrite(new BadRequest('test'), withJwt);
				const { line: notDecoded } = await handleAndWrite(new BadRequest('test'), withBrokenJwt);
				const { line: missing } = await handleAndWrite(new BadRequest('test'));

				expect(decoded.user).to.deep.equal({ accountId: 'account1', userId: 'user1' });
				expect(notDecoded.user).to.deep.equal({ status: 'Can not decode jwt.' });
				expect(missing.user).to.deep.equal({ status: 'No jwt is set.' });
			});

			it('should read the jwt from the cookie, as the authentication does', async () => {
				const token = jwt.sign({ accountId: 'account1', userId: 'user1' }, 'test-key');
				const otherToken = jwt.sign({ accountId: 'account2', userId: 'user2' }, 'test-key');
				const withCookie = { ...createRequest(), headers: { cookie: `other=1; jwt=${token}` } };
				const withBoth = {
					...createRequest(),
					headers: { cookie: `jwt=${token}`, authorization: `Bearer ${otherToken}` },
				};
				const withBrokenCookie = { ...createRequest(), headers: { cookie: 'jwt=broken' } };

				const { line: fromCookie } = await handleAndWrite(new BadRequest('test'), withCookie);
				const { line: cookieFirst } = await handleAndWrite(new BadRequest('test'), withBoth);
				const { line: notDecoded } = await handleAndWrite(new BadRequest('test'), withBrokenCookie);

				expect(fromCookie.user).to.deep.equal({ accountId: 'account1', userId: 'user1' });
				expect(cookieFirst.user).to.deep.equal({ accountId: 'account1', userId: 'user1' });
				expect(notDecoded.user).to.deep.equal({ status: 'Can not decode jwt.' });
			});

			it('should keep fields of the error that have the name of a logger field', async () => {
				const error = new BadRequest('test');
				error.level = 'error level';
				error.timestamp = 'error timestamp';

				const { line } = await handleAndWrite(error);

				expect(line).to.include({
					level: 'error',
					type: 'error',
					errorLevel: 'error level',
					errorType: 'FeathersError',
					errorTimestamp: 'error timestamp',
				});
				expect(line.timestamp).not.to.equal('error timestamp');
				expect(error.level).to.equal('error level');
			});

			it('should still mask secrets in the flat line', async () => {
				const error = new BadRequest('login failed', { clientSecret: 'secretClientValue', schoolId: 'school' });
				const req = {
					...createRequest({ password: 'secretBodyPassword', name: 'test' }),
					originalUrl: '/passwordRecovery/secretRecoveryToken?page=2',
				};

				const { output, line } = await handleAndWrite(error, req);

				['secretClientValue', 'secretBodyPassword', 'secretRecoveryToken'].forEach((secret) =>
					expect(output).not.to.include(secret)
				);
				expect(line.message).to.equal('login failed');
				expect(line.url).to.equal('/passwordRecovery/***?page=2');
				expect(line.errors.schoolId).to.equal('school');
				expect(line.data.name).to.equal('test');
				expect(line.maskingFailed).to.equal(undefined);
			});

			it('should write a flat line when masking fails', async () => {
				const error = new BadRequest('test');
				Object.defineProperty(error, 'broken', {
					enumerable: true,
					get: () => {
						throw new Error('getter failed');
					},
				});

				const { line } = await handleAndWrite(error);

				expect(line).to.include({ message: 'test', name: 'BadRequest', maskingFailed: true });
			});
		});
	});

	describe('when the url contains a secret', () => {
		let app;
		let loggerErrorStub;

		before(() => {
			app = express();
			app.use((req, res, next) => next(new Error('test error')));
			errorHandler(app);
		});

		beforeEach(() => {
			loggerErrorStub = sinon.stub(logger, 'error');
		});

		afterEach(() => {
			sinon.restore();
		});

		const getLoggedUrl = () => {
			expect(loggerErrorStub.calledOnce).to.equal(true);

			return loggerErrorStub.firstCall.args[0].url;
		};

		it('should not log the token of /sharetoken/:token', async () => {
			await request(app).get('/api/v3/sharetoken/secretShareToken/import');

			expect(getLoggedUrl()).to.equal('/api/v3/sharetoken/***/import');
			expect(JSON.stringify(loggerErrorStub.firstCall.args)).to.not.include('secretShareToken');
		});

		it('should not log the secret of /registrations/by-secret/:registrationSecret', async () => {
			await request(app).get('/api/v3/registrations/by-secret/secretRegistration');

			expect(getLoggedUrl()).to.equal('/api/v3/registrations/by-secret/***');
			expect(JSON.stringify(loggerErrorStub.firstCall.args)).to.not.include('secretRegistration');
		});

		it('should not log the token of /passwordRecovery/:token', async () => {
			await request(app).get('/passwordRecovery/secretRecoveryToken');

			expect(getLoggedUrl()).to.equal('/passwordRecovery/***');
		});

		it('should log other urls unchanged', async () => {
			await request(app).get('/courses/123?foo=bar');

			expect(getLoggedUrl()).to.equal('/courses/123?foo=bar');
		});

		it('should redact query params with a sensitive name and keep the others', async () => {
			await request(app).get('/rooms?shareToken=secretShareToken&page=2');

			expect(getLoggedUrl()).to.equal('/rooms?shareToken=***&page=2');
		});

		it('should redact secrets after doubled slashes', async () => {
			await request(app).get('/api/v3//sharetoken/secretShareToken');

			expect(getLoggedUrl()).to.equal('/api/v3//sharetoken/***');
		});

		it('should still remove a secret query', async () => {
			await request(app).get('/sharetoken/secretShareToken?accessToken=secretQueryToken');

			expect(getLoggedUrl()).to.equal('/sharetoken/***?<secretQuery>');
		});
	});
});
