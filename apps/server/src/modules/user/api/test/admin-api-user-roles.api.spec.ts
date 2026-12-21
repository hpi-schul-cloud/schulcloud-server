import { ConfigurationModule } from '@infra/configuration';
import { JwtWhitelistAdapter } from '@infra/jwt-whitelist';
import { SESSION_VALKEY_CLIENT_CONFIG_TOKEN, ValkeyMode } from '@infra/valkey-client';
import { EntityManager } from '@mikro-orm/mongodb';
import { RoleName } from '@modules/role';
import { roleFactory } from '@modules/role/testing';
import { schoolEntityFactory } from '@modules/school/testing';
import { AdminApiServerTestModule } from '@modules/server/admin-api.server.app.module';
import { User } from '@modules/user';
import { type INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { cleanupCollections } from '@testing/cleanup-collections';
import { JwtAuthenticationFactory } from '@testing/factory/jwt-authentication.factory';
import { UserAndAccountTestFactory } from '@testing/factory/user-and-account.test.factory';
import { TEST_JWT_CONFIG_TOKEN, TestJwtModuleConfig } from '@testing/test-jwt-module.config';
import supertest from 'supertest';
import type { Server } from 'node:net';

describe('Admin API - User role updates', () => {
	const basePath = '/admin/users';
	let app: INestApplication<Server>;
	let em: EntityManager;
	let jwtConfig: TestJwtModuleConfig;

	const patchAs = async (
		user: { id: string; school: { id: string }; roles: { getItems: () => { id: string }[] } },
		account: { id: string },
		targetUserId: string,
		roleNames: RoleName[]
	) => {
		const token = JwtAuthenticationFactory.createJwt(
			{
				accountId: account.id,
				userId: user.id,
				schoolId: user.school.id,
				roles: user.roles.getItems().map((role) => role.id),
				isServiceAccount: false,
				support: false,
				isExternalUser: false,
			},
			jwtConfig
		);
		await app.get(JwtWhitelistAdapter).addToWhitelist(account.id, 'jti');

		return supertest(app.getHttpServer())
			.patch(`${basePath}/${targetUserId}/roles`)
			.set('Authorization', `Bearer ${token}`)
			.send({ roleNames });
	};

	beforeAll(async () => {
		const module: TestingModule = await Test.createTestingModule({
			imports: [AdminApiServerTestModule, ConfigurationModule.register(TEST_JWT_CONFIG_TOKEN, TestJwtModuleConfig)],
		})
			.overrideProvider(SESSION_VALKEY_CLIENT_CONFIG_TOKEN)
			.useValue({ mode: ValkeyMode.IN_MEMORY })
			.compile();

		app = module.createNestApplication();
		await app.init();
		em = app.get(EntityManager);
		jwtConfig = module.get(TEST_JWT_CONFIG_TOKEN);
	});

	beforeEach(async () => {
		await cleanupCollections(em);
	});

	afterAll(async () => {
		await cleanupCollections(em);
		await app.close();
	});

	it('requires an authenticated user', async () => {
		const response = await supertest(app.getHttpServer())
			.patch(`${basePath}/000000000000000000000000/roles`)
			.send({ roleNames: [RoleName.ADMINISTRATOR] });

		expect(response.status).toBe(401);
	});

	it('rejects role updates from non-superheroes', async () => {
		const school = schoolEntityFactory.buildWithId();
		const { studentUser, studentAccount } = UserAndAccountTestFactory.buildStudent({ school });
		const { studentUser: targetUser } = UserAndAccountTestFactory.buildStudent({ school });
		await em.persist([school, studentUser, studentAccount, targetUser]).flush();

		const response = await patchAs(studentUser, studentAccount, targetUser.id, [RoleName.ADMINISTRATOR]);

		expect(response.status).toBe(403);
	});

	it('allows a superhero to update user roles', async () => {
		const school = schoolEntityFactory.buildWithId();
		const teacherRole = roleFactory.buildWithId({ name: RoleName.TEACHER });
		const { superheroUser, superheroAccount } = UserAndAccountTestFactory.buildSuperhero({ school });
		const { studentUser: targetUser } = UserAndAccountTestFactory.buildStudent({ school });
		const originalFirstName = targetUser.firstName;
		const originalSchoolId = targetUser.school.id;
		await em.persist([school, teacherRole, superheroUser, superheroAccount, targetUser]).flush();

		const response = await patchAs(superheroUser, superheroAccount, targetUser.id, [RoleName.TEACHER]);

		expect(response.status).toBe(200);
		const updatedUser = await em.findOneOrFail(User, targetUser.id, { populate: ['roles'] });
		expect(updatedUser.roles.getItems().map((role) => role.name)).toEqual([RoleName.TEACHER]);
		expect(updatedUser.firstName).toBe(originalFirstName);
		expect(updatedUser.school.id).toBe(originalSchoolId);
	});
});
