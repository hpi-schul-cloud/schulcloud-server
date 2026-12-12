const { authenticate } = require('@feathersjs/authentication');
const { iff, isProvider, disallow } = require('feathers-hooks-common');
const {
	modelServices: { prepareInternalParams },
} = require('../../../utils');
const { userModel } = require('../model');
const { hasReadPermissionForUser } = require('../hooks/index.hooks');

const {
	mapPaginationQuery,
	resolveToIds,
	restrictToCurrentSchool,
	permitGroupOperation,
	denyIfNotCurrentSchool,
	computeProperty,
	addCollation,
	blockDisposableEmail,
	getRestrictPopulatesHook,
	preventPopulate,
} = require('../../../hooks');
const {
	mapRoleFilterQuery,
	checkUnique,
	checkUniqueEmail,
	checkJwt,
	checkUniqueAccount,
	updateAccountUsername,
	sanitizeData,
	pinIsVerified,
	decorateUser,
	decorateAvatar,
	decorateUsers,
	handleClassId,
	enforceRoleHierarchyOnCreate,
	filterResult,
	generateRegistrationLink,
	rejectLegacySendRegistration,
	includeOnlySchoolRoles,
} = require('../hooks/userService');

// const USER_RABBIT_EXCHANGE = 'user';
class UserService {
	constructor(options) {
		this.options = options || {};
	}

	find(params) {
		return this.app.service('usersModel').find(prepareInternalParams(params));
	}

	get(id, params) {
		return this.app.service('usersModel').get(id, prepareInternalParams(params));
	}

	create(data, params) {
		return this.app.service('usersModel').create(data, prepareInternalParams(params));
	}

	update(id, data, params) {
		return this.app.service('usersModel').update(id, data, prepareInternalParams(params));
	}

	patch(id, data, params) {
		return this.app.service('usersModel').patch(id, data, prepareInternalParams(params));
	}

	/* used in tests testObjects.cleanup() */
	remove(id, params) {
		return this.app.service('usersModel').remove(id, prepareInternalParams(params));
	}

	async setup(app) {
		this.app = app;
	}
}

const userService = new UserService({
	paginate: {
		default: 1000,
		max: 5000,
	},
});

const populateWhitelist = {
	roles: ['_id', 'name', 'permissions', 'roles'],
	schoolId: ['_id', 'name'],
};

const notDeletedFilter = (context) => {
	context.params.query.$and = context.params.query.$and || [];
	context.params.query.$and.push({
		$or: [{ deletedAt: { $exists: false } }, { deletedAt: null }, { deletedAt: { $gte: new Date() } }]
	});
}

const userHooks = {
	before: {
		all: [],
		find: [
			mapPaginationQuery,
			// resolve ids for role strings (e.g. 'TEACHER')
			resolveToIds('/roles', 'params.query.roles', 'name'),
			authenticate('jwt'),
			iff(isProvider('external'), restrictToCurrentSchool),
			iff(isProvider('external'), getRestrictPopulatesHook(populateWhitelist)),
			mapRoleFilterQuery,
			notDeletedFilter,
			addCollation,
			iff(isProvider('external'), includeOnlySchoolRoles),
		],
		get: [authenticate('jwt'), iff(isProvider('external'), getRestrictPopulatesHook(populateWhitelist))],
		create: [
			checkJwt(),
			rejectLegacySendRegistration,
			iff(isProvider('external'), preventPopulate),
			iff(isProvider('external'), pinIsVerified),
			iff(isProvider('external'), restrictToCurrentSchool),
			iff(isProvider('external'), enforceRoleHierarchyOnCreate),
			sanitizeData,
			checkUnique,
			checkUniqueAccount,
			blockDisposableEmail('email'),
			generateRegistrationLink,
			resolveToIds('/roles', 'data.roles', 'name'),
		],
		update: [
			iff(isProvider('external'), disallow()),
			iff(isProvider('external'), preventPopulate),
			authenticate('jwt'),
			sanitizeData,
			checkUniqueEmail,
			resolveToIds('/roles', 'data.$set.roles', 'name'),
		],
		patch: [
			iff(isProvider('external'), disallow()),
			authenticate('jwt'),
			permitGroupOperation,
			sanitizeData,
			checkUniqueEmail,
			resolveToIds('/roles', 'data.roles', 'name'),
			updateAccountUsername,
		],
		remove: [disallow('external')],
	},
	after: {
		all: [],
		find: [decorateAvatar, decorateUsers, iff(isProvider('external'), [filterResult])],
		get: [
			decorateAvatar,
			decorateUser,
			computeProperty(userModel, 'getPermissions', 'permissions'),
			iff(isProvider('external'), [
				hasReadPermissionForUser,
				denyIfNotCurrentSchool({
					errorMessage: 'Der angefragte Nutzer ist unbekannt!',
				}),
			]),
			iff(isProvider('external'), filterResult),
		],
		create: [handleClassId],
	},
};

module.exports = {
	userHooks,
	userService,
};
