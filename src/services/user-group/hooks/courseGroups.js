const { NotFound, BadRequest } = require('../../../errors');
const { hasRoleNoHook } = require('../../../hooks');
const { equal } = require('../../../helper/compare').ObjectId;

const restrictToUsersCourses = async (context) => {
	const userIsSuperhero = await hasRoleNoHook(context, context.params.account.userId, 'superhero');
	if (userIsSuperhero) return context;

	const { userId } = context.params.account;
	const usersCourses = await context.app.service('courses').find({
		query: {
			$or: [{ userIds: userId }, { teacherIds: userId }, { substitutionIds: userId }],
		},
	});
	const usersCoursesIds = usersCourses.data.map((c) => c._id);

	if (context.method === 'create') {
		if (!context.data.courseId) {
			throw new BadRequest('courseId required');
		}
	}

	if (['create', 'patch', 'update'].includes(context.method)) {
		if (context.data.courseId && !usersCoursesIds.some((uid) => equal(uid, context.data.courseId))) {
			throw new NotFound('invalid courseId');
		}
	}

	if (['find', 'patch', 'update', 'remove'].includes(context.method)) {
		context.params.query.$and = context.params.query.$and || [];
		context.params.query.$and.push({
			courseId: { $in: usersCoursesIds },
		});
	}
	return context;
};

const denyIfNotInCourse = async (context) => {
	const { userId } = context.params.account;
	const course = await context.app.service('courses').get(context.result.courseId);
	const userInCourse =
		course.userIds.some((id) => equal(id, userId)) ||
		course.teacherIds.some((id) => equal(id, userId)) ||
		course.substitutionIds.some((id) => equal(id, userId));
	if (!userInCourse) throw new NotFound(`no record found for id '${context.id}'`);
	return context;
};

/**
 * Restricts operations on a single course group to members of the course group
 * and to teachers and substitution teachers of the course the group belongs to.
 */
const restrictToCourseGroupMembersOrTeachers = async (context) => {
	const { userId } = context.params.account;

	const courseGroup = await context.app.service('courseGroupModel').get(context.id);
	const isCourseGroupMember = (courseGroup.userIds || []).some((id) => equal(id, userId));
	if (isCourseGroupMember) return context;

	const course = await context.app.service('courseModel').get(courseGroup.courseId);
	const isCourseTeacher = [...(course.teacherIds || []), ...(course.substitutionIds || [])].some((id) =>
		equal(id, userId)
	);
	if (isCourseTeacher) return context;

	throw new NotFound(`no record found for id '${context.id}'`);
};

module.exports = { denyIfNotInCourse, restrictToUsersCourses, restrictToCourseGroupMembersOrTeachers };
