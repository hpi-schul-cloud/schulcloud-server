const { authenticate } = require('@feathersjs/authentication');
const { iff, isProvider } = require('feathers-hooks-common');
const {
	restrictToCurrentSchool,
	hasPermission,
	denyIfNotCurrentSchool,
	permitGroupOperation,
} = require('../../../hooks');
const {
	modelServices: { prepareInternalParams },
} = require('../../../utils');
const { removeLessonsByCourseGroupId } = require('./removeDependentLessons');

const {
	restrictToUsersCourses,
	denyIfNotInCourse,
	restrictToCourseGroupMembersOrTeachers,
} = require('../hooks/courseGroups');

class CourseGroups {
	constructor(options) {
		this.options = options || {};
	}

	find(params) {
		return this.app.service('courseGroupModel').find(prepareInternalParams(params));
	}

	get(id, params) {
		return this.app.service('courseGroupModel').get(id, prepareInternalParams(params));
	}

	create(data, params) {
		return this.app.service('courseGroupModel').create(data, prepareInternalParams(params));
	}

	update(id, data, params) {
		/* redirect to patch, since otherwise school and course restrictions dont apply.
		WARNING: thus currently update is not guaranteed to be idempotent. This should be fixed when possible. */
		return this.app.service('courseGroupModel').patch(id, data, prepareInternalParams(params));
	}

	patch(id, data, params) {
		return this.app.service('courseGroupModel').patch(id, data, prepareInternalParams(params));
	}

	async remove(id, params) {
		// remove the course group first, so its lessons are only removed if the restricted removal succeeded
		const courseGroup = await this.app.service('courseGroupModel').remove(id, prepareInternalParams(params));
		await removeLessonsByCourseGroupId(id);
		return courseGroup;
	}

	setup(app) {
		this.app = app;
	}
}

const courseGroupService = new CourseGroups({
	paginate: {
		default: 25,
		max: 100,
	},
});

const courseGroupHooks = {
	before: {
		all: [authenticate('jwt')],
		find: [
			iff(isProvider('external'), [hasPermission('COURSE_VIEW'), restrictToCurrentSchool, restrictToUsersCourses]),
		],
		get: [hasPermission('COURSE_VIEW')],
		create: [
			iff(isProvider('external'), [
				hasPermission('COURSEGROUP_CREATE'),
				restrictToCurrentSchool,
				restrictToUsersCourses,
			]),
		],
		update: [
			iff(isProvider('external'), [
				hasPermission('COURSEGROUP_EDIT'),
				restrictToCurrentSchool,
				restrictToUsersCourses,
				permitGroupOperation,
				restrictToCourseGroupMembersOrTeachers,
			]),
		],
		patch: [
			iff(isProvider('external'), [
				hasPermission('COURSEGROUP_EDIT'),
				restrictToCurrentSchool,
				restrictToUsersCourses,
				permitGroupOperation,
				restrictToCourseGroupMembersOrTeachers,
			]),
		],
		remove: [
			iff(isProvider('external'), [
				hasPermission('COURSEGROUP_CREATE'),
				restrictToCurrentSchool,
				restrictToUsersCourses,
				permitGroupOperation,
				restrictToCourseGroupMembersOrTeachers,
			]),
		],
	},
	after: {
		all: [],
		find: [],
		get: [
			iff(isProvider('external'), [
				denyIfNotCurrentSchool({
					errorMessage: 'You do not have valid permissions to access this.',
				}),
				denyIfNotInCourse,
			]),
		],
		create: [],
		update: [],
		patch: [],
		remove: [],
	},
};

module.exports = { courseGroupService, courseGroupHooks };
