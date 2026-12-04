const chai = require('chai');
const { ObjectId } = require('mongoose').Types;
const appPromise = require('../../../src/app');
const { submissionModel } = require('../../../src/services/homework/model');
const { setupNestServices, closeNestServices } = require('../../utils/setup.nest.services');
const testObjects = require('../helpers/testObjects')(appPromise());

const { expect } = chai;

async function createSubmission(
	teachers,
	students,
	publicSubmission = false,
	substitutionTeachers = [],
	courseStudents = [],
	createTeacherPrivateSubmission = false
) {
	const originalTeacher = teachers[0];
	const submitterId = students[0];
	const studentIds = students.map((s) => s._id);
	const courseStudentIds = courseStudents.map((s) => s._id);

	const course = !createTeacherPrivateSubmission
		? await testObjects.createTestCourse({
				teacherIds: teachers.map((t) => t._id),
				substitutionIds: substitutionTeachers.map((s) => s._id),
				userIds: [...new Set([...studentIds, ...courseStudentIds])],
				schoolId: originalTeacher.schoolId,
		  })
		: undefined;

	const courseId = course ? course._id : undefined;
	const homework = await testObjects.createTestHomework({
		teacherId: originalTeacher._id,
		name: 'Testaufgabe',
		description: 'Schreibe ein Essay über Goethes Werk',
		availableDate: Date.now(),
		dueDate: '2030-11-16T12:47:00.000Z',
		private: createTeacherPrivateSubmission,
		archived: [originalTeacher._id],
		lessonId: null,
		courseId,
		publicSubmissions: publicSubmission,
	});
	return testObjects.createTestSubmission({
		schoolId: originalTeacher.schoolId,
		courseId,
		homeworkId: homework._id,
		studentId: submitterId,
		teamMembers: studentIds,
		comment: 'egal wie dicht du bist, Goethe war Dichter.',
	});
}

const getStoredSubmission = (id) => submissionModel.findById(id).lean().exec();

async function createHomeworkInCourse() {
	const [teacher, student] = await Promise.all([
		testObjects.createTestUser({ roles: ['teacher'] }),
		testObjects.createTestUser({ roles: ['student'] }),
	]);
	const course = await testObjects.createTestCourse({ teacherIds: [teacher._id], userIds: [student._id] });
	const homework = await testObjects.createTestHomework({
		teacherId: teacher._id,
		courseId: course._id,
		dueDate: '2030-11-16T12:47:00.000Z',
	});
	return { teacher, student, course, homework };
}

async function createGradedSubmission() {
	const [teacher, student] = await Promise.all([
		testObjects.createTestUser({ roles: ['teacher'] }),
		testObjects.createTestUser({ roles: ['student'] }),
	]);
	const submission = await createSubmission([teacher], [student]);
	await submissionModel
		.updateOne({ _id: submission._id }, { grade: 50, gradeComment: 'teacher comment', graded: true })
		.exec();
	const storedSubmission = await getStoredSubmission(submission._id);
	return { teacher, student, storedSubmission };
}

async function expectError(request, code, message) {
	try {
		await request;
		throw new Error('should have failed.');
	} catch (err) {
		expect(err.message).to.not.equal('should have failed.');
		expect(err.code).to.equal(code);
		if (message) {
			expect(err.message).to.equal(message);
		}
	}
}

describe('submission service', function test() {
	let app;
	this.timeout(4000);
	let server;
	let nestServices;

	before(async () => {
		app = await appPromise();
		server = await app.listen(0);
		nestServices = await setupNestServices(app);
	});

	after(async () => {
		await server.close();
		await closeNestServices(nestServices);
	});

	it('lets student add a submission', async () => {
		const [teacher, student] = await Promise.all([
			testObjects.createTestUser({ roles: ['teacher'] }),
			testObjects.createTestUser({ roles: ['student'] }),
		]);
		const course = await testObjects.createTestCourse({
			teacherIds: [teacher._id],
			userIds: [student._id],
		});
		const homework = await testObjects.createTestHomework({
			teacherId: teacher._id,
			name: 'Testaufgabe',
			description: 'was ist deine Lieblingsfarbe?',
			availableDate: Date.now(),
			dueDate: '2030-11-16T12:47:00.000Z',
			private: false,
			archived: [teacher._id],
			lessonId: null,
			courseId: course._id,
		});
		const params = await testObjects.generateRequestParamsFromUser(student);
		params.query = {};
		const result = await app.service('submissions').create(
			{
				schoolId: course.schoolId,
				courseId: course._id,
				homeworkId: homework._id,
				studentId: student._id,
				comment: 'rot! nein, blau!!',
			},
			params
		);
		expect(result).to.not.be.undefined;
		expect(result).to.haveOwnProperty('_id');
		expect(result.teamMembers.length).to.equal(1);
		expect(result.teamMembers[0].toString()).to.equal(student._id.toString());
		expect(result.comment).to.eq('rot! nein, blau!!');
	});

	it('lets teacher grade submission', async () => {
		const [teacher, student] = await Promise.all([
			testObjects.createTestUser({ roles: ['teacher'] }),
			testObjects.createTestUser({ roles: ['student'] }),
		]);
		const submission = await createSubmission([teacher], [student]);
		const params = await testObjects.generateRequestParamsFromUser(teacher);
		const result = await app.service('submissions').patch(submission._id, { grade: 99 }, params);
		expect(result).to.not.be.undefined;
		expect(result).to.haveOwnProperty('_id');
		expect(result.grade).to.eq(99);
	});

	it('lets co-teacher grade submission', async () => {
		const [originalTeacher, coTeacher, student] = await Promise.all([
			testObjects.createTestUser({ roles: ['teacher'] }),
			testObjects.createTestUser({ roles: ['teacher'] }),
			testObjects.createTestUser({ roles: ['student'] }),
		]);
		const submission = await createSubmission([originalTeacher, coTeacher], [student]);
		const params = await testObjects.generateRequestParamsFromUser(coTeacher);
		const result = await app.service('submissions').patch(submission._id, { grade: 0 }, params);
		expect(result).to.not.be.undefined;
		expect(result).to.haveOwnProperty('_id');
		expect(result.grade).to.eq(0);
	});

	it('lets substitution teacher grade submission', async () => {
		const [originalTeacher, substitutionTeacher, student] = await Promise.all([
			testObjects.createTestUser({ roles: ['teacher'] }),
			testObjects.createTestUser({ roles: ['teacher'] }),
			testObjects.createTestUser({ roles: ['student'] }),
		]);
		const submission = await createSubmission([originalTeacher], [student], false, [substitutionTeacher]);
		const params = await testObjects.generateRequestParamsFromUser(substitutionTeacher);
		const result = await app.service('submissions').patch(submission._id, { grade: 100 }, params);
		expect(result).to.not.be.undefined;
		expect(result).to.haveOwnProperty('_id');
		expect(result.grade).to.eq(100);
	});

	describe('grading permissions', () => {
		[
			{ grade: 100 },
			{ grade: '100' },
			{ grade: 0 },
			{ grade: null },
			{ gradeComment: 'well done' },
			{ gradeComment: '' },
			{ graded: true },
			{ graded: 'true' },
			{ graded: false },
		].forEach((data) => {
			it(`student can NOT PATCH own submission with ${JSON.stringify(data)}`, async () => {
				const { student, storedSubmission } = await createGradedSubmission();
				const params = await testObjects.generateRequestParamsFromUser(student);

				await expectError(app.service('submissions').patch(storedSubmission._id, data, params), 403);

				expect(await getStoredSubmission(storedSubmission._id)).to.deep.equal(storedSubmission);
			});
		});

		it('student can NOT CREATE a submission with a grade given as string', async () => {
			const { student, course, homework } = await createHomeworkInCourse();
			const params = await testObjects.generateRequestParamsFromUser(student);

			await expectError(
				app.service('submissions').create(
					{
						schoolId: course.schoolId,
						homeworkId: homework._id,
						studentId: student._id,
						comment: 'self graded',
						grade: '100',
						graded: 'true',
					},
					params
				),
				403
			);

			expect(await submissionModel.countDocuments({ homeworkId: homework._id }).exec()).to.equal(0);
		});

		it('student can still PATCH own submission without grading fields', async () => {
			const { student, storedSubmission } = await createGradedSubmission();
			const params = await testObjects.generateRequestParamsFromUser(student);

			const result = await app
				.service('submissions')
				.patch(storedSubmission._id, { comment: 'updated', submitted: true }, params);

			expect(result.comment).to.eq('updated');
			expect(result.submitted).to.eq(true);
			expect(result.grade).to.eq(50);
			expect(result.gradeComment).to.eq('teacher comment');
			expect(result.graded).to.eq(true);
		});
	});

	describe('mongo operators and dotted keys', () => {
		const invalidDataMessage = 'Invalid submission data.';

		['teacher', 'student'].forEach((role) => {
			describe(`as ${role}`, () => {
				const setup = async () => {
					const { storedSubmission, ...users } = await createGradedSubmission();
					const params = await testObjects.generateRequestParamsFromUser(users[role]);
					return { storedSubmission, params };
				};

				[
					{ $set: { grade: 100 } },
					{ $unset: { gradeComment: 1 } },
					{ $rename: { comment: 'gradeComment' } },
					{ $push: { teamMembers: '5f2987e020834114b8efd6f8' } },
					{ 'teamMembers.0': '5f2987e020834114b8efd6f8' },
				].forEach((data) => {
					it(`can NOT PATCH a submission with ${JSON.stringify(data)}`, async () => {
						const { storedSubmission, params } = await setup();

						await expectError(
							app.service('submissions').patch(storedSubmission._id, data, params),
							400,
							invalidDataMessage
						);

						expect(await getStoredSubmission(storedSubmission._id)).to.deep.equal(storedSubmission);
					});
				});

				it('can NOT CREATE a submission with mongo operators', async () => {
					const { storedSubmission, params } = await setup();

					await expectError(
						app.service('submissions').create(
							{
								schoolId: storedSubmission.schoolId,
								homeworkId: storedSubmission.homeworkId,
								studentId: storedSubmission.studentId,
								$set: { grade: 100 },
							},
							params
						),
						400,
						invalidDataMessage
					);

					expect(await submissionModel.countDocuments({ homeworkId: storedSubmission.homeworkId }).exec()).to.equal(1);
				});
			});
		});
	});

	describe('internally managed fields', () => {
		const getInternalFields = () => ({
			_id: new ObjectId().toString(),
			__v: 5,
			createdAt: '2000-01-01T00:00:00.000Z',
			updatedAt: '2000-01-01T00:00:00.000Z',
		});

		['teacher', 'student'].forEach((role) => {
			describe(`as ${role}`, () => {
				it('can NOT overwrite them when patching a submission', async () => {
					const { storedSubmission, ...users } = await createGradedSubmission();
					const params = await testObjects.generateRequestParamsFromUser(users[role]);
					const data = { comment: 'updated', ...getInternalFields() };

					await app.service('submissions').patch(storedSubmission._id, data, params);

					expect(await getStoredSubmission(storedSubmission._id)).to.deep.equal({
						...storedSubmission,
						comment: 'updated',
					});
				});

				it('can NOT set them when creating a submission', async () => {
					const { course, homework, ...users } = await createHomeworkInCourse();
					const params = await testObjects.generateRequestParamsFromUser(users[role]);
					const internalFields = getInternalFields();
					const data = {
						schoolId: course.schoolId,
						homeworkId: homework._id,
						studentId: users.student._id,
						...internalFields,
					};
					const startTime = Date.now();

					const { _id } = await app.service('submissions').create(data, params);

					const createdSubmission = await getStoredSubmission(_id);
					expect(createdSubmission._id.toString()).to.not.equal(internalFields._id);
					expect(createdSubmission.__v).to.equal(0);
					expect(createdSubmission.createdAt.getTime()).to.be.at.least(startTime);
					expect(createdSubmission.updatedAt.getTime()).to.be.at.least(startTime);
				});
			});
		});
	});

	describe('update', () => {
		['teacher', 'student'].forEach((role) => {
			it(`${role} can NOT UPDATE (replace) a submission`, async () => {
				const { storedSubmission, ...users } = await createGradedSubmission();
				const params = await testObjects.generateRequestParamsFromUser(users[role]);
				const { schoolId, homeworkId, studentId, teamMembers } = storedSubmission;
				const data = { schoolId, homeworkId, studentId, teamMembers, comment: 'replaced' };

				await expectError(app.service('submissions').update(storedSubmission._id, data, params), 405);

				expect(await getStoredSubmission(storedSubmission._id)).to.deep.equal(storedSubmission);
			});
		});
	});

	describe('remove', () => {
		['teacher', 'student'].forEach((role) => {
			it(`${role} can NOT REMOVE a submission`, async () => {
				const { storedSubmission, ...users } = await createGradedSubmission();
				const params = await testObjects.generateRequestParamsFromUser(users[role]);

				await expectError(app.service('submissions').remove(storedSubmission._id, params), 405);

				expect(await getStoredSubmission(storedSubmission._id)).to.deep.equal(storedSubmission);
			});
		});
	});

	it('teacher can FIND private submissions', async () => {
		const { _id: schoolId } = await testObjects.createTestSchool();
		const [teacher, student] = await Promise.all([
			testObjects.createTestUser({ roles: ['teacher'], schoolId }),
			testObjects.createTestUser({ roles: ['student'], schoolId }),
		]);
		await createSubmission([teacher], [student], false, [], [], true);
		const params = await testObjects.generateRequestParamsFromUser(teacher);
		params.query = {};
		const result = await app.service('submissions').find(params);
		expect(result).to.not.be.undefined;
		expect(result.total).to.equal(1);
	});

	it('course teacher can FIND course submissions', async () => {
		const { _id: schoolId } = await testObjects.createTestSchool();
		const [teacher, student] = await Promise.all([
			testObjects.createTestUser({ roles: ['teacher'], schoolId }),
			testObjects.createTestUser({ roles: ['student'], schoolId }),
		]);
		await createSubmission([teacher], [student]);
		const submissionService = app.service('submissions');
		const params = await testObjects.generateRequestParamsFromUser(teacher);
		params.query = {};
		const result = await submissionService.find(params);
		expect(result).to.not.be.undefined;
		expect(result.total).to.equal(1);
	});

	it('substitution teacher can FIND course submissions', async () => {
		const { _id: schoolId } = await testObjects.createTestSchool();
		const [courseTeacher, substitutionTeacher, student] = await Promise.all([
			testObjects.createTestUser({ roles: ['teacher'], schoolId }),
			testObjects.createTestUser({ roles: ['teacher'], schoolId }),
			testObjects.createTestUser({ roles: ['student'], schoolId }),
		]);
		await createSubmission([courseTeacher], [student], false, [substitutionTeacher]);
		const submissionService = app.service('submissions');
		const params = await testObjects.generateRequestParamsFromUser(substitutionTeacher);
		params.query = {};
		const result = await submissionService.find(params);
		expect(result).to.not.be.undefined;
		expect(result.total).to.equal(1);
	});

	it('team member can FIND team submissions', async () => {
		const { _id: schoolId } = await testObjects.createTestSchool();
		const [teacher, submitter, teamMember] = await Promise.all([
			testObjects.createTestUser({ roles: ['teacher'], schoolId }),
			testObjects.createTestUser({ roles: ['student'], schoolId }),
			testObjects.createTestUser({ roles: ['student'], schoolId }),
		]);
		await createSubmission([teacher], [submitter, teamMember]);
		const submissionService = app.service('submissions');
		const params = await testObjects.generateRequestParamsFromUser(teamMember);
		params.query = {};
		const result = await submissionService.find(params);
		expect(result).to.not.be.undefined;
		expect(result.total).to.equal(1);
	});

	it('team member CAN NOT FIND team submissions of private homework', async () => {
		const { _id: schoolId } = await testObjects.createTestSchool();
		const [teacher, submitter, teamMember] = await Promise.all([
			testObjects.createTestUser({ roles: ['teacher'], schoolId }),
			testObjects.createTestUser({ roles: ['student'], schoolId }),
			testObjects.createTestUser({ roles: ['student'], schoolId }),
		]);
		await createSubmission([teacher], [submitter, teamMember], false, [], [], true);
		const submissionService = app.service('submissions');
		const params = await testObjects.generateRequestParamsFromUser(teamMember);
		params.query = {};
		const result = await submissionService.find(params);
		expect(result).to.not.be.undefined;
		expect(result.total).to.equal(0);
	});

	it('course member CAN NOT FIND team submissions of private homework', async () => {
		const { _id: schoolId } = await testObjects.createTestSchool();
		const [teacher, submitter, courseMember] = await Promise.all([
			testObjects.createTestUser({ roles: ['teacher'], schoolId }),
			testObjects.createTestUser({ roles: ['student'], schoolId }),
			testObjects.createTestUser({ roles: ['student'], schoolId }),
		]);
		await createSubmission([teacher], [submitter], true, [], [courseMember], true);
		const submissionService = app.service('submissions');
		const params = await testObjects.generateRequestParamsFromUser(courseMember);
		params.query = {};
		const result = await submissionService.find(params);
		expect(result).to.not.be.undefined;
		expect(result.total).to.equal(0);
	});

	it('teacher can NOT FIND all submissions on the school', async () => {
		const { _id: schoolId } = await testObjects.createTestSchool();
		const [originalTeacher, teacher, student] = await Promise.all([
			testObjects.createTestUser({ roles: ['teacher'], schoolId }),
			testObjects.createTestUser({ roles: ['teacher'], schoolId }),
			testObjects.createTestUser({ roles: ['student'], schoolId }),
		]);
		await createSubmission([originalTeacher], [student]);
		const params = await testObjects.generateRequestParamsFromUser(teacher);
		params.query = {};
		const result = await app.service('submissions').find(params);
		expect(result).to.not.be.undefined;
		expect(result.total).to.equal(0);
	});

	it('student can NOT FIND other students submissions', async () => {
		const { _id: schoolId } = await testObjects.createTestSchool();
		const [teacher, student, otherStudent] = await Promise.all([
			testObjects.createTestUser({ roles: ['teacher'], schoolId }),
			testObjects.createTestUser({ roles: ['student'], schoolId }),
			testObjects.createTestUser({ roles: ['student'], schoolId }),
		]);
		await createSubmission([teacher], [student]);
		const params = await testObjects.generateRequestParamsFromUser(otherStudent);
		params.query = {};
		const result = await app.service('submissions').find(params);
		expect(result).to.not.be.undefined;
		expect(result.total).to.equal(0);
	});

	it('course student can FIND other students public course submissions', async () => {
		const { _id: schoolId } = await testObjects.createTestSchool();
		const [teacher, student, otherStudent] = await Promise.all([
			testObjects.createTestUser({ roles: ['teacher'], schoolId }),
			testObjects.createTestUser({ roles: ['student'], schoolId }),
			testObjects.createTestUser({ roles: ['student'], schoolId }),
		]);
		await createSubmission([teacher], [student], true, [], [otherStudent]);
		const submissionService = app.service('submissions');
		const params = await testObjects.generateRequestParamsFromUser(otherStudent);
		params.query = {};
		const result = await submissionService.find(params);
		expect(result).to.not.be.undefined;
		expect(result.total).to.equal(1);
	});

	it('outside student can NOT FIND other students public course submissions', async () => {
		const { _id: schoolId } = await testObjects.createTestSchool();
		const [teacher, student, otherStudent] = await Promise.all([
			testObjects.createTestUser({ roles: ['teacher'], schoolId }),
			testObjects.createTestUser({ roles: ['student'], schoolId }),
			testObjects.createTestUser({ roles: ['student'], schoolId }),
		]);
		await createSubmission([teacher], [student], true);
		const submissionService = app.service('submissions');
		const params = await testObjects.generateRequestParamsFromUser(otherStudent);
		params.query = {};
		const result = await submissionService.find(params);
		expect(result).to.not.be.undefined;
		expect(result.total).to.equal(0);
	});

	it('student can NOT GET other students submissions', async () => {
		const { _id: schoolId } = await testObjects.createTestSchool();
		const [teacher, student, otherStudent] = await Promise.all([
			testObjects.createTestUser({ roles: ['teacher'], schoolId }),
			testObjects.createTestUser({ roles: ['student'], schoolId }),
			testObjects.createTestUser({ roles: ['student'], schoolId }),
		]);
		const submission = await createSubmission([teacher], [student]);
		const params = await testObjects.generateRequestParamsFromUser(otherStudent);
		params.query = {};
		try {
			await app.service('submissions').get(submission._id, params);
			throw new Error('should have failed.');
		} catch (err) {
			expect(err.message).to.not.equal('should have failed.');
			expect(err.code).to.equal(403);
		}
	});

	it('course teacher can GET course submissions', async () => {
		const { _id: schoolId } = await testObjects.createTestSchool();
		const [teacher, student] = await Promise.all([
			testObjects.createTestUser({ roles: ['teacher'], schoolId }),
			testObjects.createTestUser({ roles: ['student'], schoolId }),
		]);
		const submission = await createSubmission([teacher], [student]);
		const submissionService = app.service('submissions');
		const params = await testObjects.generateRequestParamsFromUser(teacher);
		params.query = {};
		const result = await submissionService.get(submission._id, params);
		expect(result).to.haveOwnProperty('_id');
		expect(result.comment).to.eq('egal wie dicht du bist, Goethe war Dichter.');
	});

	it('substitution teacher can GET course submissions', async () => {
		const { _id: schoolId } = await testObjects.createTestSchool();
		const [courseTeacher, substitutionTeacher, student] = await Promise.all([
			testObjects.createTestUser({ roles: ['teacher'], schoolId }),
			testObjects.createTestUser({ roles: ['teacher'], schoolId }),
			testObjects.createTestUser({ roles: ['student'], schoolId }),
		]);
		const submission = await createSubmission([courseTeacher], [student], false, [substitutionTeacher]);
		const submissionService = app.service('submissions');
		const params = await testObjects.generateRequestParamsFromUser(substitutionTeacher);
		params.query = {};
		const result = await submissionService.get(submission._id, params);
		expect(result).to.haveOwnProperty('_id');
		expect(result.comment).to.eq('egal wie dicht du bist, Goethe war Dichter.');
	});

	it('team member can GET team submissions', async () => {
		const { _id: schoolId } = await testObjects.createTestSchool();
		const [teacher, submitter, teamMember] = await Promise.all([
			testObjects.createTestUser({ roles: ['teacher'], schoolId }),
			testObjects.createTestUser({ roles: ['student'], schoolId }),
			testObjects.createTestUser({ roles: ['student'], schoolId }),
		]);
		const submission = await createSubmission([teacher], [submitter, teamMember]);
		const submissionService = app.service('submissions');
		const params = await testObjects.generateRequestParamsFromUser(teamMember);
		params.query = {};
		const result = await submissionService.get(submission._id, params);
		expect(result).to.haveOwnProperty('_id');
		expect(result.comment).to.eq('egal wie dicht du bist, Goethe war Dichter.');
	});

	it('course student can GET other students public course submissions', async () => {
		const { _id: schoolId } = await testObjects.createTestSchool();
		const [teacher, student, otherStudent] = await Promise.all([
			testObjects.createTestUser({ roles: ['teacher'], schoolId }),
			testObjects.createTestUser({ roles: ['student'], schoolId }),
			testObjects.createTestUser({ roles: ['student'], schoolId }),
		]);
		const submission = await createSubmission([teacher], [student], true, [], [otherStudent]);
		const submissionService = app.service('submissions');
		const params = await testObjects.generateRequestParamsFromUser(otherStudent);
		params.query = {};
		const result = await submissionService.get(submission._id, params);
		expect(result).to.haveOwnProperty('_id');
		expect(result.comment).to.eq('egal wie dicht du bist, Goethe war Dichter.');
	});

	it('outside student can NOT GET other students public course submissions', async () => {
		const { _id: schoolId } = await testObjects.createTestSchool();
		const [teacher, student, otherStudent] = await Promise.all([
			testObjects.createTestUser({ roles: ['teacher'], schoolId }),
			testObjects.createTestUser({ roles: ['student'], schoolId }),
			testObjects.createTestUser({ roles: ['student'], schoolId }),
		]);
		const submission = await createSubmission([teacher], [student], true);
		const params = await testObjects.generateRequestParamsFromUser(otherStudent);
		params.query = {};
		try {
			await app.service('submissions').get(submission._id, params);
			throw new Error('should have failed.');
		} catch (err) {
			expect(err.message).to.not.equal('should have failed.');
			expect(err.code).to.equal(403);
		}
	});
});
