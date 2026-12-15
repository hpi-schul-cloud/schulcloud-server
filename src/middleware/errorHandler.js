const { Configuration } = require('@hpi-schul-cloud/commons');
const cookie = require('cookie');
const jwt = require('jsonwebtoken');
const OpenApiValidator = require('express-openapi-validator');

const { SilentError, PageNotFound, AutoLogout, BruteForcePrevention } = require('../errors');
const {
	BusinessError,
	TechnicalError,
	ValidationError,
	DocumentNotFound,
	AssertionError,
	InternalServerError,
} = require('../errors');
const { API_VALIDATION_ERROR_TYPE } = require('../errors/commonErrorTypes');

const { isApplicationError, isFeatherError, isSilentError, cleanupIncomingMessage } = require('../errors/utils');
const logger = require('../logger');
const { isSensitiveName } = require('../../dist/apps/server/infra/logger/sensitive-value');
const { redactSecretsInText } = require('../../dist/apps/server/infra/logger/url-path-secrets');

const MAX_LEVEL_FILTER = 12;

// The schemes of the authentication (Feathers JWTStrategy), without regard to case.
const AUTHORIZATION_SCHEME = /^(?:Bearer|JWT)\s+/i;

// The jwt cookie first, then the Authorization header: the order of the authentication (CustomJwtStrategy).
// The browser sends the cookie, the legacy client sends the header. A header without a scheme is taken as the token.
const getJwtFromRequest = (req) => {
	const cookies = cookie.parse(req.headers.cookie || '');
	if (cookies.jwt) {
		return cookies.jwt;
	}
	const { authorization } = req.headers;
	// Not a text for a repeated header of a hand-built request; the authentication finds no token then either.
	if (typeof authorization === 'string' && authorization !== '') {
		return authorization.replace(AUTHORIZATION_SCHEME, '');
	}

	return undefined;
};

const getRequestInfo = (req) => {
	const info = {
		url: redactSecretsInText(req.originalUrl),
		data: req.body,
		method: req.method,
	};

	try {
		const token = getJwtFromRequest(req);
		const decodedJWT = token ? jwt.decode(token) : undefined;

		// user is always an object, so that a log query can rely on one type of the field.
		if (decodedJWT && decodedJWT.accountId) {
			info.user = {
				accountId: decodedJWT.accountId,
				userId: decodedJWT.userId,
			};
			if (decodedJWT.support === true) {
				info.support = {
					supportJWT: true,
					supportUserId: decodedJWT.supportUserId,
				};
			}
		} else if (token) {
			info.user = { status: 'Can not decode jwt.' };
		} else {
			info.user = { status: 'No jwt is set.' };
		}
	} catch (err) {
		// Maybe we found a better solution, but we can not display the full error message with stack trace
		// it can contain jwt informations
		info.user = { status: err.message };
	}

	return info;
};

// Fields of a log line that belong to the logger: it overwrites level and type of an entry, and a timestamp of the
// entry would replace the time of the line. The same fields of an error are logged under another name.
const LOGGER_FIELDS = { level: 'errorLevel', type: 'errorType', timestamp: 'errorTimestamp' };

const FALLBACK_MESSAGE = 'Error without a message';

const isNonEmptyText = (value) => typeof value === 'string' && value !== '';

// A number, boolean or bigint as text, so that such a thrown value or message is not lost.
const toText = (value) => (['number', 'boolean', 'bigint'].includes(typeof value) ? String(value) : value);

const MAX_MESSAGE_LENGTH = 10000;

// Where a long message may be cut. A token, hash or e-mail address contains none of these characters.
const MESSAGE_SEPARATOR = /[\s,;]/;

// A quoted name, a colon and a quoted or numeric value, as in JSON that was put into a message.
// The closing quote may be missing at the end of the text (a cut message).
const JSON_PAIR_IN_TEXT = /"([^"\\]{1,100})"(\s*:\s*)(?:"(?:[^"\\]|\\[\s\S]|\\$)*(?:"|$)|-?\d[\d.eE+-]*)/g;
// A JSON web token or the start of one: base64url parts joined by dots, the first one a JSON object
// ("eyJ" is the encoded '{"'). Also matches an encrypted token with five parts, and a token inside a longer word.
const JWT_IN_TEXT = /eyJ[A-Za-z0-9_-]{1,2000}(?:\.[A-Za-z0-9_-]*){1,4}/g;
const BCRYPT_HASH_IN_TEXT = /\$2[abxy]?\$\d{2}\$[./A-Za-z0-9]{1,53}/g;
// Everything around an "@" up to a blank or a punctuation mark that ends an address, so that addresses with
// letters of any alphabet are found. The last part has letters only: lodash@4.17.21 is not an address.
const EMAIL_IN_TEXT =
	/[^\s@"'<>()[\]{},;:\\]{1,64}@[^\s@"'<>()[\]{},;:\\.]{1,63}(?:\.[^\s@"'<>()[\]{},;:\\.]{1,63}){0,7}\.\p{L}{2,63}/gu;

// Replaces the text and number values of secret keys. After a pair with another key the search goes on inside
// that pair: its value can hold the next pair ("data":"{"password":"..."}").
const maskJsonPairsInText = (text) => {
	let result = '';
	let position = 0;
	JSON_PAIR_IN_TEXT.lastIndex = 0;
	let match = JSON_PAIR_IN_TEXT.exec(text);
	while (match !== null) {
		const [pair, key, separator] = match;
		if (isSecretDataKey(key)) {
			result += `${text.slice(position, match.index)}"${key}"${separator}"<secret>"`;
			position = match.index + pair.length;
		} else {
			JSON_PAIR_IN_TEXT.lastIndex = match.index + 1;
		}
		match = JSON_PAIR_IN_TEXT.exec(text);
	}

	return result + text.slice(position);
};

/**
 * Masks secrets and e-mail addresses in the text of an error message. Field values of the entry are masked by their
 * key (filterSecretValue), a text has no key. Messages are built from request data in places,
 * so the text is masked by what can be recognized in it:
 * - text and number values of secret keys in embedded JSON ("password":"...", "cookie":"..."). An object or array
 *   under a secret key is not replaced as a whole, its values only where their own keys are secret.
 * - JSON web tokens and bcrypt hashes by their shape,
 * - e-mail addresses, like the values of the email keys.
 * Not recognized: other secrets in a free text, other notations such as key=value, and the keys of JSON that is
 * escaped inside a JSON string (tokens, hashes and addresses in it are still found by their shape).
 * Only this text is masked: texts in nested fields of the entry are masked by their key as before,
 * and the response to the client keeps the message.
 *
 * A text above the maximum length is cut after the last blank, comma or semicolon before the limit, so the cut
 * never leaves a part of a token, hash or address at the end. Without such a character only the length is logged.
 * The limit also bounds the time of the patterns.
 */
const maskSecretsInMessage = (text) => {
	let shown = text;
	let rest = '';
	if (text.length > MAX_MESSAGE_LENGTH) {
		let end = MAX_MESSAGE_LENGTH;
		while (end > 0 && !MESSAGE_SEPARATOR.test(text[end - 1])) {
			end -= 1;
		}
		shown = text.slice(0, end);
		rest = `[cut, ${text.length} characters]`;
	}

	const masked = maskJsonPairsInText(shown)
		.replace(JWT_IN_TEXT, '<secret>')
		.replace(BCRYPT_HASH_IN_TEXT, '<secret>')
		.replace(EMAIL_IN_TEXT, (email) => maskEmail(email));

	return masked + rest;
};

/**
 * The text for the "message" field of the log line. It is never empty and never an object:
 * the logger writes an entry without a message text as { message: <whole entry> }, i.e. as JSON inside JSON.
 */
const getLogMessage = (error) => {
	const thrownText = toText(error);
	if (isNonEmptyText(thrownText)) {
		return maskSecretsInMessage(thrownText);
	}

	const message = toText(getMessageFromUnhandledError(error || {}));
	if (isNonEmptyText(message)) {
		return maskSecretsInMessage(message);
	}

	return isNonEmptyText((error || {}).name) ? error.name : FALLBACK_MESSAGE;
};

// An application error without a code gets the one its response is sent with (getErrorResponse).
const getLogCode = (error) => {
	if (typeof error !== 'object' || error === null) {
		return undefined;
	}
	if (isSilentError(error)) {
		// Answered with 200, the client must not see that something failed.
		return 200;
	}
	if (error.code === undefined && isApplicationError(error)) {
		return getErrorResponseFromBusinessError(error).code;
	}

	return error.code;
};

/**
 * The fields of the error for the log line, on the root level of the entry.
 * The spread does not copy what is not enumerable: the message of Feathers, application and built-in errors
 * and the name of built-in errors. Both are set here.
 */
const getErrorLogData = (error) => {
	// Something else than an error was thrown or passed to next(), e.g. a text.
	const fields = typeof error === 'object' && error !== null ? { ...error } : {};

	Object.entries(LOGGER_FIELDS).forEach(([field, logField]) => {
		if (Object.prototype.hasOwnProperty.call(fields, field)) {
			fields[logField] = fields[field];
			delete fields[field];
		}
	});

	if (isApplicationError(error) || isFeatherError(error)) {
		// nested in errors
		cleanupIncomingMessage(fields.errors);
	}

	const { message } = error || {};
	if (typeof message === 'object' && message !== null && !(message instanceof Error)) {
		// Kept as data and masked by its keys like the other fields, the message field itself has to be a text.
		// Not for an Error as message: its text is the message of the line, and it would add a stack.
		fields.errorMessage = message;
	}
	fields.message = getLogMessage(error);

	const name = isNonEmptyText(fields.name) ? fields.name : (error || {}).name;
	if (name !== undefined) {
		fields.name = name;
	}
	const code = getLogCode(error);
	if (code !== undefined) {
		fields.code = code;
	}

	return fields;
};

const skipErrorLogging = (error) =>
	error instanceof PageNotFound ||
	error.code === 405 ||
	error instanceof AutoLogout ||
	error instanceof BruteForcePrevention;

const formatAndLogErrors = (error, req, res, next) => {
	if (error) {
		if (skipErrorLogging(error)) {
			logger.debug(createLogEntry(() => error, error));
			logger.warning(error.name);
			return next(error);
		}

		// for tests level is set to emerg, set LOG_LEVEL=debug for see it
		// Logging the error object won't print error's stack trace. You need to ask for it specifically
		// The masking works on a copy of the log entry and does not change the error or the request. Unchanged from
		// before: filterSecrets filters the secret query of req.originalUrl, and cleanupIncomingMessage in
		// getErrorLogData converts error.errors.response in place.
		const logEntry = createLogEntry(() => {
			const errorLogData = getErrorLogData(error);
			const requestInfo = getRequestInfo(req);

			return { ...errorLogData, ...requestInfo };
		}, error);
		logger.error(logEntry);
	}
	return next(error);
};

// Personal data and other Feathers-only fields, deliberately not in the shared secret rule (isSensitiveName),
// so that the Nest logger keeps logging them. Passwords, tokens, authorization and the like come from isSensitiveName.
// Compared in lower case.
const additionalSecretDataKeys = [
	'headers',
	'ticket',
	'firstName',
	'lastName',
	'email',
	'birthday',
	'description',
	'gradeComment',
	'_csrf',
	'student-email',
	'toHash',
].map((k) => k.toLocaleLowerCase());

// Only values of these keys are masked as an email address (som****@example.org); other secrets become '<secret>'.
const emailDataKeys = ['email', 'student-email'];

const isSecretDataKey = (key) => isSensitiveName(key) || additionalSecretDataKeys.includes(key.toLocaleLowerCase());

const maskEmail = (value) => {
	const [local, domain] = value.split('@');
	if (local.length > 3) {
		return `${local.slice(0, 3)}${'*'.repeat(local.length - 3)}@${domain}`;
	}

	return `${'*'.repeat(local.length)}@${domain}`;
};

const filterSecretValue = (key, value) => {
	// Booleans are not masked: they cannot hold a credential and flags such as forcePasswordChange must stay readable.
	if (!isSecretDataKey(key) || typeof value === 'boolean') {
		return value;
	}

	const isEmailKey = emailDataKeys.includes(key.toLocaleLowerCase());
	if (isEmailKey && typeof value === 'string' && /^[^@\s]{3,}[^@\s]*@[^@\s]+\.[^@\s]+$/.test(value)) {
		return maskEmail(value);
	}

	return '<secret>';
};

// Same prototype, own enumerable fields; an Error also keeps its name, message, stack and cause.
const shallowCopy = (value) => {
	if (Array.isArray(value)) {
		return [...value];
	}

	const copy = Object.create(Object.getPrototypeOf(value));
	const keys =
		value instanceof Error
			? [...new Set(['name', 'message', 'stack', 'cause', ...Object.keys(value)])]
			: Object.keys(value);
	keys.forEach((key) => {
		const descriptor = Object.getOwnPropertyDescriptor(value, key);
		if (descriptor) {
			// A data property in any case: the value is read once, getters of the original are not copied.
			Object.defineProperty(copy, key, {
				value: value[key],
				enumerable: descriptor.enumerable,
				writable: true,
				configurable: true,
			});
		}
	});

	return copy;
};

const DEPTH_MARKER = '<max level exceeded>';

// The fields that are masked. The cause of new Error(message, { cause }) is not enumerable,
// but the logger writes it, so it is masked like an enumerable field.
const getMaskedEntries = (value) => {
	const entries = Object.entries(value);
	const hasHiddenCause =
		value instanceof Error &&
		Object.prototype.hasOwnProperty.call(value, 'cause') &&
		!Object.prototype.propertyIsEnumerable.call(value, 'cause');
	if (hasHiddenCause) {
		entries.push(['cause', value.cause]);
	}

	return entries;
};

const isPlainObject = (value) => {
	const prototype = Object.getPrototypeOf(value);

	return prototype === Object.prototype || prototype === null;
};

const isObjectId = (value) => value._bsontype === 'ObjectId';

const isBinary = (value) =>
	value instanceof ArrayBuffer ||
	(typeof SharedArrayBuffer !== 'undefined' && value instanceof SharedArrayBuffer) ||
	ArrayBuffer.isView(value);

const getClassName = (value) => {
	const { constructor } = Object.getPrototypeOf(value);

	return typeof constructor === 'function' && constructor.name ? constructor.name : 'Object';
};

/**
 * Objects that are not walked field by field: request, response, socket, agent, stream or cookie jar objects
 * are large and hold raw header strings (ClientRequest._header, IncomingMessage.rawHeaders) with credentials.
 * Returns the value to log instead, or undefined for plain objects, arrays and errors, which are masked.
 */
const summarizeObject = (value) => {
	if (Array.isArray(value) || value instanceof Error || isPlainObject(value)) {
		return undefined;
	}
	// Logged as before: as an ISO date and as the hex id.
	if (value instanceof Date || isObjectId(value)) {
		return value;
	}
	if (isBinary(value)) {
		return `[Binary ${value.byteLength} bytes]`;
	}

	return `[${getClassName(value)}]`;
};

/**
 * Returns the value with secrets replaced. Only plain objects, arrays and errors are walked; other objects
 * are summarized (summarizeObject). An object that contains a secret is copied, never changed:
 * the same objects are used elsewhere (reused request options, cookie jars).
 * An object without secrets is returned as it is.
 * Each original object gets one copy per log entry (state), so an object reachable on several paths
 * (axios error.config === error.response.config) is masked the same on all of them, and cycles end.
 */
const maskValue = (value, level, state) => {
	if (typeof value !== 'object' || value === null) {
		return value;
	}
	const summary = summarizeObject(value);
	if (summary !== undefined) {
		return summary;
	}
	if (level > MAX_LEVEL_FILTER) {
		return DEPTH_MARKER;
	}
	// A copy cut at the depth limit is only reused on a path at least as deep; a shallower path masks it again.
	const cached = state.done.get(value);
	if (cached && (!state.truncated.has(value) || cached.level <= level)) {
		return cached.result;
	}
	// A cycle back to an object that is still being masked points to its copy, which is filled below.
	if (state.inProgress.has(value)) {
		const pending = state.inProgress.get(value);
		pending.copy = pending.copy || shallowCopy(value);
		return pending.copy;
	}

	const pending = {};
	state.inProgress.set(value, pending);
	const changes = [];
	let truncated = false;
	getMaskedEntries(value).forEach(([key, item]) => {
		const maskedItem = filterSecretValue(key, item);
		const newItem = maskedItem !== item ? maskedItem : maskValue(item, level + 1, state);
		if (typeof item === 'object' && item !== null && (newItem === DEPTH_MARKER || state.truncated.has(item))) {
			truncated = true;
		}
		if (newItem !== item) {
			changes.push([key, newItem]);
		}
	});
	state.inProgress.delete(value);
	if (truncated) {
		state.truncated.add(value);
	} else {
		state.truncated.delete(value);
	}

	let result = value;
	if (changes.length > 0 || pending.copy) {
		result = pending.copy || shallowCopy(value);
		changes.forEach(([key, newItem]) => {
			result[key] = newItem;
		});
	}
	state.done.set(value, { result, level });

	return result;
};

// One masking pass over everything that is logged.
const maskLogEntry = (entry) =>
	maskValue(entry, 0, { done: new WeakMap(), inProgress: new WeakMap(), truncated: new WeakSet() });

const readSafely = (read) => {
	try {
		return read();
	} catch {
		return undefined;
	}
};

/**
 * Builds and masks the log entry and never throws: if that fails (e.g. a getter that throws),
 * only the error name and message are logged, never the unmasked data.
 */
const createLogEntry = (buildEntry, error) => {
	try {
		return maskLogEntry(buildEntry());
	} catch {
		const name = readSafely(() => error.name);
		// Without a message text the logger would nest this entry under "message".
		const message = readSafely(() => getLogMessage(error)) || FALLBACK_MESSAGE;

		return {
			name: typeof name === 'string' ? name : undefined,
			message,
			maskingFailed: true,
		};
	}
};

const secretQueryKeys = (() => ['accessToken', 'access_token'].map((k) => k.toLocaleLowerCase()))();
const filterQuery = (url) => {
	let newUrl = url;
	secretQueryKeys.forEach((key) => {
		// key is lower case
		if (newUrl.toLocaleLowerCase().includes(key)) {
			// first step cut complet query
			// maybe todo later add query as object of keys and remove keys with filter
			newUrl = url.split('?')[0];
			newUrl += '?<secretQuery>';
		}
	});
	return newUrl;
};

// The params of application errors are returned to the client (validation_errors, assertion_errors).
// They were masked before the response was built; this keeps that, without changing the error.
const maskedResponseParams = new WeakMap();

// important that it is not added it to logs
const filterSecrets = (error, req, res, next) => {
	if (error) {
		// req.url = filterQuery(req.url);
		req.originalUrl = filterQuery(req.originalUrl);
		if (typeof error === 'object') {
			let params;
			try {
				params = maskLogEntry({ ...error.params });
			} catch {
				// Never return unmasked params to the client. An empty object keeps the type clients expect.
				params = {};
			}
			maskedResponseParams.set(error, params);
		}
	}
	return next(error);
};

const getResponseParams = (error) => (maskedResponseParams.has(error) ? maskedResponseParams.get(error) : error.params);

const createErrorDetailTO = (code, type, title, message, customFields = {}) => ({
	code,
	type,
	title,
	message,
	...customFields,
});

const getErrorResponseFromBusinessError = (error) => {
	const customFields = {};
	let code = 500;
	const { message: type, title, defaultMessage: message } = error;

	if (error instanceof BusinessError) {
		if (error instanceof ValidationError) {
			code = 400;
			Object.assign(customFields, { validation_errors: getResponseParams(error) });
		}
	} else if (error instanceof TechnicalError) {
		if (error instanceof DocumentNotFound) {
			code = 404;
		} else if (error instanceof AssertionError) {
			Object.assign(customFields, { assertion_errors: getResponseParams(error) });
		}
	}

	return createErrorDetailTO(code, type, title, message, customFields);
};

const getMessageFromUnhandledError = (error) =>
	error.message instanceof Error && error.message.message ? error.message.message : error.message;

const getErrorResponse = (error, req, res, next) => {
	let errorDetail;
	if (isSilentError(error)) {
		// do not return this as error via REST
		return res.status(200).json(SilentError.RESPONSE_CONTENT);
	}
	if (isApplicationError(error)) {
		// Application Errors
		errorDetail = getErrorResponseFromBusinessError(error);
	} else if (isFeatherError(error)) {
		// Framework Errors
		const { code, className: type, name: title, message } = error;
		errorDetail = createErrorDetailTO(code, type, title, message);
	} else {
		// Unhandled Errors
		const message = getMessageFromUnhandledError(error);
		const unhandledError = new InternalServerError(error);
		const { message: type, title } = unhandledError;
		errorDetail = createErrorDetailTO(500, type, title, message);
	}

	return res.status(errorDetail.code).json(errorDetail);
};

const convertOpenApiValidationError = (error) => {
	// todo: handle other validation errors so they are formatted properly
	let err = error;
	if (error instanceof OpenApiValidator.error.NotFound) {
		logger.debug('Open API Validation path is missing!');
		err = new PageNotFound(error);
	} else if (err instanceof OpenApiValidator.error.BadRequest) {
		err = new ValidationError(API_VALIDATION_ERROR_TYPE, err.errors);
	}
	return err;
};

const convertExternalLibraryErrors = (error, req, res, next) => {
	const err = convertOpenApiValidationError(error);
	return next(err);
};

const addTraceId = (error, req, res, next) => {
	error.traceId = (req.headers || {}).requestId || error.traceId;
	return next(error);
};

const errorHandler = (app) => {
	app.use(addTraceId);
	app.use(filterSecrets);
	app.use(convertExternalLibraryErrors);
	app.use(formatAndLogErrors);
	app.use(getErrorResponse);
};
module.exports = errorHandler;
module.exports.isSecretDataKey = isSecretDataKey;
