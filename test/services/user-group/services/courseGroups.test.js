const { expect } = require('chai');
const appPromise = require('../../../../src/app');
const testObjects = require('../../helpers/testObjects')(appPromise());
const { courseGroupModel } = require('../../../../src/services/user-group/model');
const { LessonModel } = require('../../../../src/services/lesson/model');

const { setupNestServices, closeNestServices } = require('../../../utils/setup.nest.services');

describe('courseGroup service', () => {
	let app;
	let server;
	let nestServices;

	before(async () => {
		app = await appPromise();
		server = await app.listen(0);
		nestServices = await setupNestServices(app);
	});

	after(async () => {
		await testObjects.cleanup();
		await server.close();
		await closeNestServices(nestServices);
	});

	describe('basic functions', () => {
		it('CREATE a courseGroup', async () => {
			const { _id: schoolId } = await testObjects.createTestSchool({});
			const student = await testObjects.createTestUser({ roles: ['student'], schoolId });
			const course = await testObjects.createTestCourse({ userIds: [student._id] });
			const params = await testObjects.generateRequestParamsFromUser(student);
			const result = await app.service('courseGroups').create(
				{
					name: 'testcoursegroup',
					schoolId: schoolId.toString(),
					userIds: [student._id],
					courseId: course._id,
				},
				params
			);
			expect(result).to.not.be.undefined;
			expect(result).to.haveOwnProperty('_id');
			expect(result.name).to.eq('testcoursegroup');
			expect(result.schoolId.toString()).to.eq(schoolId.toString());
			// make sure course was saved to db
			const dbResult = await courseGroupModel.findById(result._id).lean().exec();
			expect(dbResult).to.not.be.undefined;
			expect(dbResult).to.haveOwnProperty('_id');
			expect(dbResult.name).to.eq('testcoursegroup');
			expect(dbResult.schoolId.toString()).to.eq(schoolId.toString());
		});

		it('GET a courseGroup', async () => {
			const { _id: schoolId } = await testObjects.createTestSchool({});
			const student = await testObjects.createTestUser({ roles: ['student'], schoolId });
			const { _id: courseId } = await testObjects.createTestCourse({ schoolId, userIds: [student._id] });
			const courseGroup = await testObjects.createTestCourseGroup({ schoolId, courseId, userIds: [student._id] });
			const params = await testObjects.generateRequestParamsFromUser(student);
			params.query = {};
			const result = await app.service('courseGroups').get(courseGroup._id, params);
			expect(result).to.not.be.undefined;
			expect(result).to.haveOwnProperty('_id');
			expect(result).to.haveOwnProperty('name');
			expect(result.schoolId.toString()).to.eq(schoolId.toString());
		});

		it('FIND courseGroups', async () => {
			const { _id: schoolId } = await testObjects.createTestSchool({});
			const student = await testObjects.createTestUser({ roles: ['student'], schoolId });
			const { _id: courseId } = await testObjects.createTestCourse({ schoolId, userIds: [student._id] });
			const courseGroup = await testObjects.createTestCourseGroup({ schoolId, courseId, userIds: [student._id] });
			const params = await testObjects.generateRequestParamsFromUser(student);
			params.query = { _id: courseGroup._id };
			const result = await app.service('courseGroups').find(params);
			expect(result.data).to.not.be.undefined;
			expect(result.total).to.equal(1);
			expect(result.data[0]).to.haveOwnProperty('_id');
			expect(result.data[0]).to.haveOwnProperty('name');
			expect(result.data[0].schoolId.toString()).to.eq(schoolId.toString());
		});

		it('PATCH a courseGroup', async () => {
			const { _id: schoolId } = await testObjects.createTestSchool({});
			const student = await testObjects.createTestUser({ roles: ['student'], schoolId });
			const studentToAdd = await testObjects.createTestUser({ roles: ['student'], schoolId });
			const { _id: courseId } = await testObjects.createTestCourse({ schoolId, userIds: [student._id] });
			const courseGroup = await testObjects.createTestCourseGroup({ schoolId, courseId, userIds: [student._id] });
			const params = await testObjects.generateRequestParamsFromUser(student);
			params.query = {};
			const result = await app
				.service('courseGroups')
				.patch(courseGroup._id, { $push: { userIds: studentToAdd._id } }, params);
			expect(result).to.not.be.undefined;
			expect(result.userIds.length).to.eq(2);
		});

		it('UPDATE a courseGroup', async () => {
			const { _id: schoolId } = await testObjects.createTestSchool({});
			const student = await testObjects.createTestUser({ roles: ['student'], schoolId });
			const { _id: courseId } = await testObjects.createTestCourse({ schoolId, userIds: [student._id] });
			const courseGroup = await testObjects.createTestCourseGroup({ schoolId, courseId, userIds: [student._id] });
			const params = await testObjects.generateRequestParamsFromUser(student);
			params.query = {};
			const result = await app.service('courseGroups').update(
				courseGroup._id,
				{
					name: 'A-Team',
					schoolId: schoolId.toString(),
					courseId,
					userIds: [student._id],
				},
				params
			);
			expect(result).to.not.be.undefined;
			expect(result.name).to.eq('A-Team');
		});

		it('REMOVE a courseGroup', async () => {
			const { _id: schoolId } = await testObjects.createTestSchool({});
			const student = await testObjects.createTestUser({ roles: ['student'], schoolId });
			const { _id: courseId } = await testObjects.createTestCourse({ schoolId, userIds: [student._id] });
			const courseGroup = await testObjects.createTestCourseGroup({ schoolId, courseId, userIds: student._id });
			const params = await testObjects.generateRequestParamsFromUser(student);
			params.query = {};
			const result = await app.service('courseGroups').remove(courseGroup._id, params);
			expect(result).to.not.be.undefined;
			expect(result).to.haveOwnProperty('_id');
		});

		it('REMOVE a courseGroup and only its dependent lessons', async () => {
			const { _id: schoolId } = await testObjects.createTestSchool({});
			const student = await testObjects.createTestUser({ roles: ['student'], schoolId });
			const { _id: courseId } = await testObjects.createTestCourse({ schoolId, userIds: [student._id] });
			const courseGroup = await testObjects.createTestCourseGroup({ schoolId, courseId, userIds: [student._id] });
			const otherCourseGroup = await testObjects.createTestCourseGroup({ schoolId, courseId, userIds: [student._id] });
			const directCourseLesson = await testObjects.createTestLesson({ courseId });
			const targetLesson = await testObjects.createTestLesson({ courseGroupId: courseGroup._id });
			const siblingCourseGroupLesson = await testObjects.createTestLesson({ courseGroupId: otherCourseGroup._id });

			const params = await testObjects.generateRequestParamsFromUser(student);
			params.query = {};

			await app.service('courseGroups').remove(courseGroup._id, params);

			expect(await LessonModel.findById(targetLesson._id).lean().exec()).to.be.null;
			expect(await LessonModel.findById(directCourseLesson._id).lean().exec()).to.not.be.null;
			expect(await LessonModel.findById(siblingCourseGroupLesson._id).lean().exec()).to.not.be.null;
		});
	});

	describe('security', () => {
		it('CREATE fails for other course', async () => {
			const { _id: schoolId } = await testObjects.createTestSchool({});
			const student = await testObjects.createTestUser({ roles: ['student'], schoolId });
			const course = await testObjects.createTestCourse({ userIds: [] });
			const params = await testObjects.generateRequestParamsFromUser(student);
			try {
				await app.service('courseGroups').create(
					{
						name: 'testcoursegroup',
						schoolId: schoolId.toString(),
						userIds: [student._id],
						courseId: course._id,
					},
					params
				);
				throw new Error('should have failed');
			} catch (err) {
				expect(err.message).to.not.equal('should have failed');
				expect(err.code).to.equal(404);
				expect(err.message).to.equal('invalid courseId');
			}
		});

		it('GET fails for user not in course', async () => {
			const { _id: schoolId } = await testObjects.createTestSchool({});
			const student = await testObjects.createTestUser({ roles: ['student'], schoolId });
			const { _id: courseId } = await testObjects.createTestCourse({ schoolId });
			const courseGroup = await testObjects.createTestCourseGroup({ schoolId, courseId, userIds: [] });
			const params = await testObjects.generateRequestParamsFromUser(student);
			params.query = {};
			try {
				await app.service('courseGroups').get(courseGroup._id, params);
				throw new Error('should have failed');
			} catch (err) {
				expect(err.message).to.not.equal('should have failed');
				expect(err.code).to.equal(404);
				expect(err.message).to.equal(`no record found for id '${courseGroup._id}'`);
			}
		});

		it('does not FIND coursegroups not belonging to a course the user is in', async () => {
			const { _id: schoolId } = await testObjects.createTestSchool({});
			const student = await testObjects.createTestUser({ roles: ['student'], schoolId });
			const { _id: courseId } = await testObjects.createTestCourse({ schoolId });
			const courseGroup = await testObjects.createTestCourseGroup({ schoolId, courseId, userIds: [] });
			const params = await testObjects.generateRequestParamsFromUser(student);
			params.query = { _id: courseGroup._id };
			const result = await app.service('courseGroups').find(params);
			expect(result.total).to.equal(0);
		});

		it('PATCH fails for user not in course', async () => {
			const { _id: schoolId } = await testObjects.createTestSchool({});
			const student = await testObjects.createTestUser({ roles: ['student'], schoolId });
			const { _id: courseId } = await testObjects.createTestCourse({ schoolId });
			const courseGroup = await testObjects.createTestCourseGroup({ schoolId, courseId, userIds: [] });
			const params = await testObjects.generateRequestParamsFromUser(student);
			params.query = {};
			try {
				await app.service('courseGroups').patch(courseGroup._id, { $push: { userIds: student._id } }, params);
				throw new Error('should have failed');
			} catch (err) {
				expect(err.message).to.not.equal('should have failed');
				expect(err.code).to.equal(404);
				expect(err.message).to.equal(`no record found for id '${courseGroup._id}'`);
				// make sure courseGroup was not patched
				const check = await app.service('courseGroups').get(courseGroup._id);
				expect(check).to.not.be.undefined;
				expect(check.userIds.length).to.equal(0);
			}
		});

		it('UPDATE fails for user not in course', async () => {
			const { _id: schoolId } = await testObjects.createTestSchool({});
			const student = await testObjects.createTestUser({ roles: ['student'], schoolId });
			const { _id: courseId } = await testObjects.createTestCourse({ schoolId });
			const { _id: otherCourseId } = await testObjects.createTestCourse({ schoolId, userIds: [student._id] });
			const courseGroup = await testObjects.createTestCourseGroup({ schoolId, courseId, userIds: [] });
			const params = await testObjects.generateRequestParamsFromUser(student);
			params.query = {};
			try {
				await app.service('courseGroups').update(
					courseGroup._id,
					{
						name: 'A-Team',
						schoolId: schoolId.toString(),
						courseId: otherCourseId,
						userIds: [student._id],
					},
					params
				);
				throw new Error('should have failed');
			} catch (err) {
				expect(err.message).to.not.equal('should have failed');
				expect(err.code).to.equal(404);
				expect(err.message).to.equal(`no record found for id '${courseGroup._id}'`);
				// make sure courseGroup was not updated
				const check = await app.service('courseGroups').get(courseGroup._id);
				expect(check).to.not.be.undefined;
				expect(check.name).to.not.equal('A-Team');
			}
		});

		it('REMOVE fails for user not in course', async () => {
			const { _id: schoolId } = await testObjects.createTestSchool({});
			const student = await testObjects.createTestUser({ roles: ['student'], schoolId });
			const { _id: courseId } = await testObjects.createTestCourse({ schoolId });
			const courseGroup = await testObjects.createTestCourseGroup({ schoolId, courseId, userIds: [] });
			const params = await testObjects.generateRequestParamsFromUser(student);
			params.query = {};
			try {
				await app.service('courseGroups').remove(courseGroup._id, params);
				throw new Error('should have failed');
			} catch (err) {
				expect(err.message).to.not.equal('should have failed');
				expect(err.code).to.equal(404);
				expect(err.message).to.equal(`no record found for id '${courseGroup._id}'`);
				// make sure courseGroup was not removed
				const check = await app.service('courseGroups').get(courseGroup._id);
				expect(check).to.not.be.undefined;
				expect(check).to.haveOwnProperty('_id');
			}
		});

		describe('when user is a teacher of the course, but not a member of the courseGroup', () => {
			it('PATCH a courseGroup should work', async () => {
				const { _id: schoolId } = await testObjects.createTestSchool({});
				const teacher = await testObjects.createTestUser({ roles: ['teacher'], schoolId });
				const student = await testObjects.createTestUser({ roles: ['student'], schoolId });
				const { _id: courseId } = await testObjects.createTestCourse({
					schoolId,
					teacherIds: [teacher._id],
					userIds: [student._id],
				});
				const courseGroup = await testObjects.createTestCourseGroup({ schoolId, courseId, userIds: [student._id] });
				const params = await testObjects.generateRequestParamsFromUser(teacher);
				params.query = {};

				const result = await app.service('courseGroups').patch(courseGroup._id, { name: 'A-Team' }, params);

				expect(result.name).to.eq('A-Team');
			});

			it('REMOVE a courseGroup should work', async () => {
				const { _id: schoolId } = await testObjects.createTestSchool({});
				const substitutionTeacher = await testObjects.createTestUser({ roles: ['teacher'], schoolId });
				const student = await testObjects.createTestUser({ roles: ['student'], schoolId });
				const { _id: courseId } = await testObjects.createTestCourse({
					schoolId,
					substitutionIds: [substitutionTeacher._id],
					userIds: [student._id],
				});
				const courseGroup = await testObjects.createTestCourseGroup({ schoolId, courseId, userIds: [student._id] });
				const lesson = await testObjects.createTestLesson({ courseGroupId: courseGroup._id });
				const params = await testObjects.generateRequestParamsFromUser(substitutionTeacher);
				params.query = {};

				await app.service('courseGroups').remove(courseGroup._id, params);

				expect(await courseGroupModel.findById(courseGroup._id).lean().exec()).to.be.null;
				expect(await LessonModel.findById(lesson._id).lean().exec()).to.be.null;
			});
		})

		describe('When user is a student and not a memember of the courseGroup, but is a member of the course', () => {
			it('PATCH fails for student in course who is not a member of the courseGroup', async () => {
				const { _id: schoolId } = await testObjects.createTestSchool({});
				const student = await testObjects.createTestUser({ roles: ['student'], schoolId });
				const groupMember = await testObjects.createTestUser({ roles: ['student'], schoolId });
				const { _id: courseId } = await testObjects.createTestCourse({
					schoolId,
					userIds: [student._id, groupMember._id],
				});
				const courseGroup = await testObjects.createTestCourseGroup({ schoolId, courseId, userIds: [groupMember._id] });
				const params = await testObjects.generateRequestParamsFromUser(student);
				params.query = {};
				try {
					await app.service('courseGroups').patch(courseGroup._id, { $push: { userIds: student._id } }, params);
					throw new Error('should have failed');
				} catch (err) {
					expect(err.message).to.not.equal('should have failed');
					expect(err.code).to.equal(404);
					expect(err.message).to.equal(`no record found for id '${courseGroup._id}'`);
				}
				const check = await courseGroupModel.findById(courseGroup._id).lean().exec();
				expect(check.userIds.map(String)).to.deep.equal([groupMember._id.toString()]);
			});

			it('UPDATE fails for student in course who is not a member of the courseGroup', async () => {
				const { _id: schoolId } = await testObjects.createTestSchool({});
				const student = await testObjects.createTestUser({ roles: ['student'], schoolId });
				const groupMember = await testObjects.createTestUser({ roles: ['student'], schoolId });
				const { _id: courseId } = await testObjects.createTestCourse({
					schoolId,
					userIds: [student._id, groupMember._id],
				});
				const courseGroup = await testObjects.createTestCourseGroup({ schoolId, courseId, userIds: [groupMember._id] });
				const params = await testObjects.generateRequestParamsFromUser(student);
				params.query = {};
				try {
					await app.service('courseGroups').update(
						courseGroup._id,
						{
							name: 'A-Team',
							schoolId: schoolId.toString(),
							courseId,
							userIds: [student._id],
						},
						params
					);
					throw new Error('should have failed');
				} catch (err) {
					expect(err.message).to.not.equal('should have failed');
					expect(err.code).to.equal(404);
					expect(err.message).to.equal(`no record found for id '${courseGroup._id}'`);
				}
				const check = await courseGroupModel.findById(courseGroup._id).lean().exec();
				expect(check.name).to.not.equal('A-Team');
			});

			it('REMOVE fails for student in course who is not a member of the courseGroup and keeps its lessons', async () => {
				const { _id: schoolId } = await testObjects.createTestSchool({});
				const student = await testObjects.createTestUser({ roles: ['student'], schoolId });
				const groupMember = await testObjects.createTestUser({ roles: ['student'], schoolId });
				const { _id: courseId } = await testObjects.createTestCourse({
					schoolId,
					userIds: [student._id, groupMember._id],
				});
				const courseGroup = await testObjects.createTestCourseGroup({ schoolId, courseId, userIds: [groupMember._id] });
				const lesson = await testObjects.createTestLesson({ courseGroupId: courseGroup._id });
				const params = await testObjects.generateRequestParamsFromUser(student);
				params.query = {};
				try {
					await app.service('courseGroups').remove(courseGroup._id, params);
					throw new Error('should have failed');
				} catch (err) {
					expect(err.message).to.not.equal('should have failed');
					expect(err.code).to.equal(404);
					expect(err.message).to.equal(`no record found for id '${courseGroup._id}'`);
				}
				expect(await courseGroupModel.findById(courseGroup._id).lean().exec()).to.not.be.null;
				expect(await LessonModel.findById(lesson._id).lean().exec()).to.not.be.null;
			});
		})

		it('REMOVE keeps the lessons of a courseGroup that cannot be removed', async () => {
			const { _id: schoolId } = await testObjects.createTestSchool({});
			const student = await testObjects.createTestUser({ roles: ['student'], schoolId });
			// the student is still a member of the courseGroup, but no longer a member of the course
			const { _id: courseId } = await testObjects.createTestCourse({ schoolId });
			const courseGroup = await testObjects.createTestCourseGroup({ schoolId, courseId, userIds: [student._id] });
			const lesson = await testObjects.createTestLesson({ courseGroupId: courseGroup._id });
			const params = await testObjects.generateRequestParamsFromUser(student);
			params.query = {};
			try {
				await app.service('courseGroups').remove(courseGroup._id, params);
				throw new Error('should have failed');
			} catch (err) {
				expect(err.message).to.not.equal('should have failed');
				expect(err.code).to.equal(404);
			}
			expect(await courseGroupModel.findById(courseGroup._id).lean().exec()).to.not.be.null;
			expect(await LessonModel.findById(lesson._id).lean().exec()).to.not.be.null;
		});
	});
});
