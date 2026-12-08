const chai = require('chai');
const { default: chaiAsPromised } = require('chai-as-promised');
const { MethodNotAllowed } = require('@feathersjs/errors');
const appPromise = require('../../../../src/app');
const testObjects = require('../../helpers/testObjects')(appPromise());
const { setupNestServices, closeNestServices } = require('../../../utils/setup.nest.services');

chai.use(chaiAsPromised);
const { expect } = chai;

describe('UserLinkImportService', () => {
	let usersLinkImportService;
	let app;
	let server;
	let nestServices;

	before(async () => {
		app = await appPromise();
		usersLinkImportService = app.service('/users/linkImport');
		server = await app.listen(0);
		nestServices = await setupNestServices(app);
	});

	after(async () => {
		await testObjects.cleanup();
		await server.close();
		await closeNestServices(nestServices);
	});

	it('is properly registered', () => {
		expect(usersLinkImportService).to.not.equal(undefined);
	});

	it('returns the user for internal calls', async () => {
		const user = await testObjects.createTestUser({ roles: ['student'], importHash: 'linkImportTestHash' });

		const result = await usersLinkImportService.get('linkImportTestHash');

		expect(result.userId.toString()).to.equal(user._id.toString());
		expect(result.importHash).to.equal('linkImportTestHash');
	});

	it('is not available for external requests', async () => {
		await testObjects.createTestUser({ roles: ['student'], importHash: 'linkImportExternalHash' });

		await expect(usersLinkImportService.get('linkImportExternalHash', { provider: 'rest' })).to.be.rejectedWith(
			MethodNotAllowed
		);
	});
});
