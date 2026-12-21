import type { EntityManager } from '@mikro-orm/mongodb';
import { PasswordRecoveryRepo, type PasswordRecoveryRecord } from './password-recovery.repo';

describe('PasswordRecoveryRepo', () => {
	const collection = {
		findOne: jest.fn(),
		findOneAndUpdate: jest.fn(),
		insertOne: jest.fn(),
		updateMany: jest.fn(),
	};
	const em = { getCollection: jest.fn(() => collection) };
	let repo: PasswordRecoveryRepo;

	beforeEach(() => {
		jest.clearAllMocks();
		repo = new PasswordRecoveryRepo(em as unknown as EntityManager);
	});

	it('reads recovery tokens from the existing Feathers collection', async () => {
		const legacyRecord = {
			_id: 'legacy-id',
			account: 'account-id',
			token: 'previously-emailed-token',
			changed: false,
			createdAt: new Date(),
			updatedAt: new Date(),
		} as PasswordRecoveryRecord;
		collection.findOne.mockResolvedValue(legacyRecord);

		await expect(repo.findByToken('previously-emailed-token')).resolves.toBe(legacyRecord);
		expect(em.getCollection).toHaveBeenCalledWith('passwordrecoveries');
		expect(collection.findOne).toHaveBeenCalledWith({ token: 'previously-emailed-token' });
	});

	it('creates new tokens in the existing collection with the legacy record shape', async () => {
		const now = new Date();

		await repo.create('account-id', 'new-token', now);

		expect(collection.insertOne).toHaveBeenCalledWith({
			account: 'account-id',
			token: 'new-token',
			changed: false,
			createdAt: now,
			updatedAt: now,
		});
	});

	it('consumes only an unused token created within the six-hour window', async () => {
		const legacyRecord = { account: 'account-id', token: 'token', changed: false } as PasswordRecoveryRecord;
		collection.findOneAndUpdate.mockResolvedValue(legacyRecord);
		const oldestValidDate = new Date(Date.now() - 6 * 60 * 60 * 1000);
		const now = new Date();

		await expect(repo.consumeIfUsable('token', oldestValidDate, now)).resolves.toBe(legacyRecord);
		expect(collection.findOneAndUpdate).toHaveBeenCalledWith(
			{ token: 'token', changed: false, createdAt: { $gte: oldestValidDate, $lte: now } },
			{ $set: { changed: true, updatedAt: now } },
			{ returnDocument: 'before' }
		);

		collection.findOneAndUpdate.mockResolvedValue(null);
		await expect(repo.consumeIfUsable('used-token', oldestValidDate, now)).resolves.toBeNull();
	});

	it('invalidates other unused tokens while preserving the newly issued token', async () => {
		const now = new Date();

		await repo.invalidateUnusedForAccount('account-id', 'new-token', now);

		expect(collection.updateMany).toHaveBeenCalledWith(
			{ account: 'account-id', token: { $ne: 'new-token' }, changed: false },
			{ $set: { changed: true, updatedAt: now } }
		);
	});
});
