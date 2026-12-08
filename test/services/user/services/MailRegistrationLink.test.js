const chai = require('chai');
const { default: chaiAsPromised } = require('chai-as-promised');
const sinon = require('sinon');
const appPromise = require('../../../../src/app');
const testObjects = require('../../helpers/testObjects')(appPromise());
const { setupNestServices, closeNestServices } = require('../../../utils/setup.nest.services');
const { Forbidden } = require('../../../../src/errors');

chai.use(chaiAsPromised);
const { expect } = chai;

const testGenericErrorMessage = 'Can not send mail(s) with registration link';

describe('MailRegistrationLinkService', () => {
	let app;
	let mailRegistrationLinkService;
	let server;
	let nestServices;

	before(async () => {
		app = await appPromise();
		mailRegistrationLinkService = app.service('/users/mail/registrationLink');
		server = await app.listen(0);
		nestServices = await setupNestServices(app);
	});

	after(async () => {
		await testObjects.cleanup();
		await server.close();
		await closeNestServices(nestServices);
	});

	afterEach(() => {
		sinon.restore();
	});

	it('sends the link to a user of the own school and marks the mail as sent', async () => {
		const { _id: schoolId } = await testObjects.createTestSchool();
		const admin = await testObjects.createTestUser({ roles: ['administrator'], schoolId });
		const student = await testObjects.createTestUser({ roles: ['student'], schoolId });
		const params = await testObjects.generateRequestParamsFromUser(admin);
		const sendMail = sinon.stub(app.service('/mails'), 'create').resolves();

		const result = await mailRegistrationLinkService.create({ userIds: [student._id.toString()] }, params);

		expect(result.totalMailsSend).to.equal(1);
		expect(sendMail.calledOnce).to.equal(true);
		const updatedStudent = await app.service('usersModel').get(student._id);
		expect(updatedStudent.preferences.registrationMailSend).to.equal(true);
	});

	it('rejects users of another school before sending a mail', async () => {
		const { _id: schoolId } = await testObjects.createTestSchool();
		const { _id: otherSchoolId } = await testObjects.createTestSchool();
		const admin = await testObjects.createTestUser({ roles: ['administrator'], schoolId });
		const student = await testObjects.createTestUser({ roles: ['student'], schoolId: otherSchoolId });
		const params = await testObjects.generateRequestParamsFromUser(admin);
		const sendMail = sinon.stub(app.service('/mails'), 'create').resolves();

		await expect(mailRegistrationLinkService.create({ userIds: [student._id.toString()] }, params)).to.be.rejectedWith(
			Forbidden
		);

		expect(sendMail.called).to.equal(false);
	});

	it('is properly registered', () => {
		expect(mailRegistrationLinkService).to.not.equal(undefined);
	});

	// https://ticketsystem.dbildungscloud.de/browse/SC-5127
	xit('student can not create', async () => {
		const student = await testObjects.createTestUser({ roles: ['student'] });
		const params = await testObjects.generateRequestParamsFromUser(student);
		params.query = {};
		try {
			await mailRegistrationLinkService.create(params);
			throw new Error('should have failed');
		} catch (err) {
			expect(err.message).to.not.equal('should have failed');
			expect(err.message).to.equal(testGenericErrorMessage);
			expect(err.code).to.equal(403);
		}
	});

	// https://ticketsystem.dbildungscloud.de/browse/SC-5127
	xit('teacher can not create', async () => {
		const teacher = await testObjects.createTestUser({ roles: ['teacher'] });
		const params = await testObjects.generateRequestParamsFromUser(teacher);
		params.query = {};
		try {
			await mailRegistrationLinkService.create(params);
			throw new Error('should have failed');
		} catch (err) {
			expect(err.message).to.not.equal('should have failed');
			expect(err.message).to.equal(testGenericErrorMessage);
			expect(err.code).to.equal(403);
		}
	});

	after(async () => {
		await testObjects.cleanup();
	});
});
