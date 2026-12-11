import { EntityManager, MikroORM, ObjectId } from '@mikro-orm/mongodb';
import { InternalServerErrorException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { cleanupCollections } from '@testing/cleanup-collections';
import { MongoMemoryDatabaseModule } from '@testing/database';
import { roomArrangementEntityFactory } from '../testing';
import {
	roomArrangementFactory,
	roomArrangementRoomInfoFactory,
	roomGroupPropsFactory,
} from '../testing/room-arrangement.factory';
import { RoomArrangementEntity } from './entity';
import { ROOM_ARRANGEMENT_DUPLICATES_BACKUP_COLLECTION, RoomArrangementRepo } from './room-arrangement.repo';

interface StoredRoomArrangement {
	_id: ObjectId;
	user: ObjectId;
	schemaVersion?: number;
	revision?: number;
	ungroupedRoomIds?: string[];
	groups?: { id: string; name: string; collapsed: boolean; roomIds: string[] }[];
	confirmGroupDeletion?: boolean;
	ungroupedCollapsed?: boolean;
	ungroupedIndex?: number;
	items?: { id: string }[];
	updatedAt?: Date;
}

describe(RoomArrangementRepo.name, () => {
	let module: TestingModule;
	let repo: RoomArrangementRepo;
	let em: EntityManager;

	beforeAll(async () => {
		module = await Test.createTestingModule({
			imports: [MongoMemoryDatabaseModule.forRoot({ entities: [RoomArrangementEntity] })],
			providers: [RoomArrangementRepo],
		}).compile();

		repo = module.get(RoomArrangementRepo);
		em = module.get(EntityManager);
		await module.get(MikroORM).getSchemaGenerator().ensureIndexes();
	});

	afterAll(async () => {
		await module.close();
	});

	afterEach(async () => {
		jest.restoreAllMocks();
		await cleanupCollections(em);
	});

	type FindOneAndUpdate = (...args: unknown[]) => Promise<unknown>;

	const spyOnFindOneAndUpdate = () => {
		const collectionPrototype = Object.getPrototypeOf(em.getCollection(RoomArrangementEntity.name)) as {
			findOneAndUpdate: FindOneAndUpdate;
		};
		const original = collectionPrototype.findOneAndUpdate;
		const spy = jest.spyOn(collectionPrototype, 'findOneAndUpdate');

		return { spy, original };
	};

	const findStoredArrangements = (userId: string): Promise<StoredRoomArrangement[]> =>
		em
			.getCollection<StoredRoomArrangement>(RoomArrangementEntity.name)
			.find({ user: new ObjectId(userId) })
			.toArray();

	describe('indexes', () => {
		it('should have a unique index on the stored field user', async () => {
			const indexes = await em.getCollection(RoomArrangementEntity.name).listIndexes().toArray();

			expect(indexes).toEqual(
				expect.arrayContaining([expect.objectContaining({ name: 'user_1', key: { user: 1 }, unique: true })])
			);
		});
	});

	describe('findOrCreateByUserId', () => {
		describe('when the user has no arrangement', () => {
			it('should create an empty arrangement with revision 0', async () => {
				const userId = new ObjectId().toHexString();

				const result = await repo.findOrCreateByUserId(userId);

				expect(result.getProps()).toEqual({
					id: expect.any(String),
					userId,
					revision: 0,
					ungroupedRoomIds: [],
					groups: [],
					confirmGroupDeletion: true,
					groupingHintDismissed: false,
					ungroupedCollapsed: false,
					ungroupedIndex: 0,
				});
				const stored = await findStoredArrangements(userId);
				expect(stored).toEqual([
					expect.objectContaining({
						_id: new ObjectId(result.id),
						schemaVersion: 2,
						revision: 0,
						ungroupedRoomIds: [],
						groups: [],
						confirmGroupDeletion: true,
						groupingHintDismissed: false,
						items: [],
					}),
				]);
			});
		});

		describe('when several requests initialize the arrangement concurrently', () => {
			it('should create exactly one document and return it to every request', async () => {
				const userId = new ObjectId().toHexString();

				const results = await Promise.all([
					repo.findOrCreateByUserId(userId),
					repo.findOrCreateByUserId(userId),
					repo.findOrCreateByUserId(userId),
					repo.findOrCreateByUserId(userId),
				]);

				const stored = await findStoredArrangements(userId);
				expect(stored).toHaveLength(1);
				expect(results.map((result) => result.id)).toEqual(Array(4).fill(stored[0]._id.toHexString()));
			});
		});

		describe('when a second document for the same user is inserted', () => {
			it('should be rejected by the unique index', async () => {
				const userId = new ObjectId().toHexString();
				await repo.findOrCreateByUserId(userId);

				const insert = em
					.getCollection(RoomArrangementEntity.name)
					.insertOne({ user: new ObjectId(userId), items: [] });

				await expect(insert).rejects.toThrow(/E11000/);
			});
		});

		describe('when the user has an arrangement in the current shape', () => {
			const setup = async () => {
				const [r1, r2] = roomArrangementRoomInfoFactory.buildList(2);
				const group = roomGroupPropsFactory.build({ roomIds: [r2.id] });
				const entity = roomArrangementEntityFactory.build({
					schemaVersion: 2,
					revision: 5,
					ungroupedRoomIds: [r1.id],
					groups: [group],
					confirmGroupDeletion: false,
					items: [{ id: r1.id }, { id: r2.id }],
				});
				await em.persist(entity).flush();
				em.clear();
				const [before] = await findStoredArrangements(entity.userId);

				return { entity, before, r1, group };
			};

			it('should return it without writing', async () => {
				const { entity, before, r1, group } = await setup();

				const result = await repo.findOrCreateByUserId(entity.userId);

				expect(result.getProps()).toEqual({
					id: entity.id,
					userId: entity.userId,
					revision: 5,
					ungroupedRoomIds: [r1.id],
					groups: [group],
					confirmGroupDeletion: false,
					groupingHintDismissed: false,
					ungroupedCollapsed: false,
					ungroupedIndex: 0,
				});
				const [after] = await findStoredArrangements(entity.userId);
				expect(after).toEqual(before);
			});
		});

		describe('when the user has an arrangement in the legacy shape', () => {
			const setup = async () => {
				const [r1, r2, r3] = roomArrangementRoomInfoFactory.buildList(3);
				const entity = roomArrangementEntityFactory.build({
					items: [{ id: r3.id }, { id: r1.id }, { id: r3.id }, { id: r2.id }],
				});
				await em.persist(entity).flush();
				em.clear();

				return { entity, r1, r2, r3 };
			};

			it('should convert it keeping the order and removing duplicates', async () => {
				const { entity, r1, r2, r3 } = await setup();

				const result = await repo.findOrCreateByUserId(entity.userId);

				expect(result.getProps()).toEqual({
					id: entity.id,
					userId: entity.userId,
					revision: 0,
					ungroupedRoomIds: [r3.id, r1.id, r2.id],
					groups: [],
					confirmGroupDeletion: true,
					groupingHintDismissed: false,
					ungroupedCollapsed: false,
					ungroupedIndex: 0,
				});
				const stored = await findStoredArrangements(entity.userId);
				expect(stored).toEqual([
					expect.objectContaining({
						_id: new ObjectId(entity.id),
						schemaVersion: 2,
						revision: 0,
						ungroupedRoomIds: [r3.id, r1.id, r2.id],
						groups: [],
						confirmGroupDeletion: true,
						groupingHintDismissed: false,
						items: [{ id: r3.id }, { id: r1.id }, { id: r2.id }],
					}),
				]);
			});

			it('should convert it only once when read concurrently', async () => {
				const { entity } = await setup();

				const results = await Promise.all([
					repo.findOrCreateByUserId(entity.userId),
					repo.findOrCreateByUserId(entity.userId),
				]);

				expect(results.map((result) => result.revision)).toEqual([0, 0]);
				const stored = await findStoredArrangements(entity.userId);
				expect(stored).toHaveLength(1);
			});
		});

		describe('when the legacy document has no items', () => {
			it('should convert it to an empty arrangement', async () => {
				const userId = new ObjectId().toHexString();
				await em.getCollection(RoomArrangementEntity.name).insertOne({ user: new ObjectId(userId) });

				const result = await repo.findOrCreateByUserId(userId);

				expect(result.ungroupedRoomIds).toEqual([]);
				expect(result.revision).toBe(0);
			});
		});

		describe('when the stored document has no ungrouped section state', () => {
			const setup = async () => {
				const groups = roomGroupPropsFactory.buildList(2);
				const entity = roomArrangementEntityFactory.build({
					schemaVersion: 2,
					revision: 4,
					ungroupedRoomIds: [],
					groups,
					confirmGroupDeletion: true,
					items: [],
				});
				await em.persist(entity).flush();
				em.clear();

				return { entity };
			};

			it('should default to an expanded section before the first group', async () => {
				const { entity } = await setup();

				const result = await repo.findOrCreateByUserId(entity.userId);

				expect(result.ungroupedCollapsed).toBe(false);
				expect(result.ungroupedIndex).toBe(0);
				const [stored] = await findStoredArrangements(entity.userId);
				expect(stored.ungroupedCollapsed).toBeUndefined();
				expect(stored.ungroupedIndex).toBeUndefined();
			});
		});

		describe('when a legacy replica wrote another order to the items of an arrangement without groups', () => {
			const setup = async () => {
				const [r1, r2, r3, hidden, joined] = roomArrangementRoomInfoFactory.buildList(5);
				const entity = roomArrangementEntityFactory.build({
					schemaVersion: 2,
					revision: 3,
					ungroupedRoomIds: [r1.id, hidden.id, r2.id, r3.id],
					groups: [],
					confirmGroupDeletion: true,
					items: [{ id: r3.id }, { id: r1.id }, { id: r2.id }, { id: joined.id }],
				});
				await em.persist(entity).flush();
				em.clear();

				return { entity, r1, r2, r3, hidden, joined };
			};

			it('should adopt the order, keep hidden rooms in their slots and raise the revision', async () => {
				const { entity, r1, r2, r3, hidden, joined } = await setup();

				const result = await repo.findOrCreateByUserId(entity.userId);

				const expectedRoomIds = [r3.id, hidden.id, r1.id, r2.id, joined.id];
				expect(result.ungroupedRoomIds).toEqual(expectedRoomIds);
				expect(result.revision).toBe(4);
				const [stored] = await findStoredArrangements(entity.userId);
				expect(stored).toEqual(
					expect.objectContaining({
						revision: 4,
						ungroupedRoomIds: expectedRoomIds,
						items: expectedRoomIds.map((id) => {
							return { id };
						}),
					})
				);
			});

			it('should use the stored document if it changes before the order is adopted', async () => {
				const { entity, r1, r2, r3, hidden } = await setup();
				const concurrentRoomIds = [r2.id, r1.id, hidden.id, r3.id];
				const { spy, original } = spyOnFindOneAndUpdate();
				spy.mockImplementationOnce(async function (this: unknown, ...args: unknown[]) {
					const document = await original.apply(this, args);
					await em.getCollection(RoomArrangementEntity.name).updateOne(
						{ _id: new ObjectId(entity.id) },
						{
							$set: {
								ungroupedRoomIds: concurrentRoomIds,
								items: concurrentRoomIds.map((id) => {
									return { id };
								}),
							},
							$inc: { revision: 1 },
						}
					);

					return document;
				});

				const result = await repo.findOrCreateByUserId(entity.userId);

				expect(result.ungroupedRoomIds).toEqual(concurrentRoomIds);
				expect(result.revision).toBe(4);
			});
		});

		describe('when a reconciling write was loaded before a legacy order was adopted', () => {
			it('should not restore the old order', async () => {
				const [r1, r2, joined] = roomArrangementRoomInfoFactory.buildList(3);
				const entity = roomArrangementEntityFactory.build({
					schemaVersion: 2,
					revision: 1,
					ungroupedRoomIds: [r1.id, r2.id],
					groups: [],
					confirmGroupDeletion: true,
					items: [{ id: r1.id }, { id: r2.id }],
				});
				await em.persist(entity).flush();
				em.clear();
				const stale = await repo.findOrCreateByUserId(entity.userId);
				await em
					.getCollection(RoomArrangementEntity.name)
					.updateOne({ _id: new ObjectId(entity.id) }, { $set: { items: [{ id: r2.id }, { id: r1.id }] } });
				await repo.findOrCreateByUserId(entity.userId);

				stale.reconcile([r1, r2, joined]);
				const saved = await repo.updateReconciledIfRevisionMatches(stale);

				expect(saved).toBe(false);
				const [stored] = await findStoredArrangements(entity.userId);
				expect(stored.ungroupedRoomIds).toEqual([r2.id, r1.id]);
			});
		});

		describe('when a legacy read dropped hidden rooms from the items', () => {
			it('should not write', async () => {
				const [r1, r2, hidden] = roomArrangementRoomInfoFactory.buildList(3);
				const entity = roomArrangementEntityFactory.build({
					schemaVersion: 2,
					revision: 2,
					ungroupedRoomIds: [r1.id, hidden.id, r2.id],
					groups: [],
					confirmGroupDeletion: true,
					items: [{ id: r1.id }, { id: r2.id }],
				});
				await em.persist(entity).flush();
				em.clear();
				const [before] = await findStoredArrangements(entity.userId);

				const result = await repo.findOrCreateByUserId(entity.userId);

				expect(result.ungroupedRoomIds).toEqual([r1.id, hidden.id, r2.id]);
				const [after] = await findStoredArrangements(entity.userId);
				expect(after).toEqual(before);
			});
		});

		describe('when a legacy replica wrote the items of an arrangement with groups', () => {
			it('should keep the arrangement and not write', async () => {
				const [r1, r2, r3] = roomArrangementRoomInfoFactory.buildList(3);
				const group = roomGroupPropsFactory.build({ roomIds: [r3.id] });
				const entity = roomArrangementEntityFactory.build({
					schemaVersion: 2,
					revision: 2,
					ungroupedRoomIds: [r1.id, r2.id],
					groups: [group],
					confirmGroupDeletion: true,
					items: [{ id: r3.id }, { id: r2.id }, { id: r1.id }],
				});
				await em.persist(entity).flush();
				em.clear();
				const [before] = await findStoredArrangements(entity.userId);

				const result = await repo.findOrCreateByUserId(entity.userId);

				expect(result.ungroupedRoomIds).toEqual([r1.id, r2.id]);
				expect(result.groups[0].roomIds).toEqual([r3.id]);
				const [after] = await findStoredArrangements(entity.userId);
				expect(after).toEqual(before);
			});
		});

		describe('when a concurrent request inserts the arrangement first', () => {
			it('should return the inserted arrangement', async () => {
				const userId = new ObjectId().toHexString();
				const existing = await repo.findOrCreateByUserId(userId);
				spyOnFindOneAndUpdate().spy.mockRejectedValueOnce(
					Object.assign(new Error('E11000 duplicate key'), { code: 11000 })
				);

				const result = await repo.findOrCreateByUserId(userId);

				expect(result.id).toBe(existing.id);
			});
		});

		describe('when the upsert fails with another error', () => {
			it('should throw it', async () => {
				const error = new Error('connection lost');
				spyOnFindOneAndUpdate().spy.mockRejectedValueOnce(error);

				await expect(repo.findOrCreateByUserId(new ObjectId().toHexString())).rejects.toBe(error);
			});
		});

		describe('when the arrangement cannot be initialized in any attempt', () => {
			it('should throw an internal server error', async () => {
				spyOnFindOneAndUpdate().spy.mockResolvedValue(null);

				await expect(repo.findOrCreateByUserId(new ObjectId().toHexString())).rejects.toThrow(
					InternalServerErrorException
				);
			});
		});
	});

	describe('updateIfRevisionMatches', () => {
		const setup = async () => {
			const [r1, r2, r3] = roomArrangementRoomInfoFactory.buildList(3);
			const hidden = roomArrangementRoomInfoFactory.build({ isVisible: false });
			const userId = new ObjectId().toHexString();
			const initial = await repo.findOrCreateByUserId(userId);
			initial.reconcile([r1, hidden, r2, r3]);
			await repo.updateIfRevisionMatches(initial);

			return { userId, r1, r2, r3, hidden, rooms: [r1, hidden, r2, r3] };
		};

		describe('when the stored revision matches', () => {
			it('should write canonical fields and items together and increment the revision', async () => {
				const { userId, r1, r2, r3, hidden, rooms } = await setup();
				const arrangement = await repo.findOrCreateByUserId(userId);
				const groupId = new ObjectId().toHexString();
				arrangement.createGroup(groupId, 'Informatik');
				arrangement.moveRoom({ roomId: r2.id, sourceGroupId: null, targetGroupId: groupId, beforeRoomId: null }, rooms);
				arrangement.moveRoom({ roomId: r3.id, sourceGroupId: null, targetGroupId: null, beforeRoomId: r1.id }, rooms);

				const result = await repo.updateIfRevisionMatches(arrangement);

				expect(result).toBe(true);
				expect(arrangement.revision).toBe(2);
				const [stored] = await findStoredArrangements(userId);
				expect(stored).toEqual(
					expect.objectContaining({
						revision: 2,
						ungroupedRoomIds: [r3.id, r1.id, hidden.id],
						groups: [{ id: groupId, name: 'Informatik', collapsed: false, roomIds: [r2.id] }],
						items: [{ id: r3.id }, { id: r1.id }, { id: hidden.id }, { id: r2.id }],
					})
				);
			});

			it('should return the persisted state after a reload', async () => {
				const { userId, r1, rooms } = await setup();
				const arrangement = await repo.findOrCreateByUserId(userId);
				arrangement.createGroup(new ObjectId().toHexString(), 'Deutsch');
				arrangement.moveRoom({ roomId: r1.id, sourceGroupId: null, targetGroupId: null, beforeRoomId: null }, rooms);
				arrangement.updatePreferences({ confirmGroupDeletion: false, groupingHintDismissed: true });
				await repo.updateIfRevisionMatches(arrangement);

				const reloaded = await repo.findOrCreateByUserId(userId);

				expect(reloaded.getProps()).toEqual(arrangement.getProps());
			});

			it('should persist the ungrouped section state and return it after a reload', async () => {
				const { userId } = await setup();
				const arrangement = await repo.findOrCreateByUserId(userId);
				const groupIds = [new ObjectId().toHexString(), new ObjectId().toHexString()];
				arrangement.createGroup(groupIds[0], 'Deutsch');
				arrangement.createGroup(groupIds[1], 'Mathe');
				arrangement.reorderGroups(groupIds, 2);
				arrangement.updatePreferences({ ungroupedCollapsed: true });

				await repo.updateIfRevisionMatches(arrangement);

				const [stored] = await findStoredArrangements(userId);
				expect(stored).toEqual(expect.objectContaining({ ungroupedCollapsed: true, ungroupedIndex: 2 }));
				const reloaded = await repo.findOrCreateByUserId(userId);
				expect(reloaded.ungroupedCollapsed).toBe(true);
				expect(reloaded.ungroupedIndex).toBe(2);
				expect(reloaded.getProps()).toEqual(arrangement.getProps());
			});
		});

		describe('when the stored revision differs', () => {
			it('should not write and return false', async () => {
				const { userId } = await setup();
				const stale = await repo.findOrCreateByUserId(userId);
				const current = await repo.findOrCreateByUserId(userId);
				current.createGroup(new ObjectId().toHexString(), 'Current');
				await repo.updateIfRevisionMatches(current);
				stale.createGroup(new ObjectId().toHexString(), 'Stale');

				const result = await repo.updateIfRevisionMatches(stale);

				expect(result).toBe(false);
				expect(stale.revision).toBe(1);
				const [stored] = await findStoredArrangements(userId);
				expect(stored.revision).toBe(2);
				expect(stored.groups?.map((group) => group.name)).toEqual(['Current']);
			});
		});

		describe('when two writes are based on the same revision', () => {
			it('should let exactly one of them win', async () => {
				const { userId } = await setup();
				const first = await repo.findOrCreateByUserId(userId);
				const second = await repo.findOrCreateByUserId(userId);
				first.createGroup(new ObjectId().toHexString(), 'First');
				second.createGroup(new ObjectId().toHexString(), 'Second');

				const results = await Promise.all([repo.updateIfRevisionMatches(first), repo.updateIfRevisionMatches(second)]);

				expect(results.filter((result) => result)).toHaveLength(1);
				const [stored] = await findStoredArrangements(userId);
				expect(stored.revision).toBe(2);
				expect(stored.groups).toHaveLength(1);
			});
		});

		describe('when the arrangement was deleted in the meantime', () => {
			it('should return false', async () => {
				const arrangement = roomArrangementFactory.build();

				const result = await repo.updateIfRevisionMatches(arrangement);

				expect(result).toBe(false);
			});
		});
	});

	describe('updateReconciledIfRevisionMatches', () => {
		const setup = async () => {
			const [r1, r2, r3] = roomArrangementRoomInfoFactory.buildList(3);
			const userId = new ObjectId().toHexString();
			const initial = await repo.findOrCreateByUserId(userId);
			initial.reconcile([r1, r2]);
			initial.createGroup(new ObjectId().toHexString(), 'Informatik');
			await repo.updateIfRevisionMatches(initial);

			return { userId, r1, r2, r3 };
		};

		describe('when the stored revision matches', () => {
			it('should write the room lists and items without increasing the revision', async () => {
				const { userId, r1, r3 } = await setup();
				const arrangement = await repo.findOrCreateByUserId(userId);
				arrangement.reconcile([r1, r3]);

				const result = await repo.updateReconciledIfRevisionMatches(arrangement);

				expect(result).toBe(true);
				expect(arrangement.revision).toBe(1);
				const [stored] = await findStoredArrangements(userId);
				expect(stored).toEqual(
					expect.objectContaining({
						revision: 1,
						ungroupedRoomIds: [r1.id, r3.id],
						groups: [expect.objectContaining({ name: 'Informatik', roomIds: [] })],
						items: [{ id: r1.id }, { id: r3.id }],
					})
				);
			});
		});

		describe('when the stored revision differs', () => {
			it('should not write and return false', async () => {
				const { userId, r1, r2, r3 } = await setup();
				const stale = await repo.findOrCreateByUserId(userId);
				const current = await repo.findOrCreateByUserId(userId);
				current.createGroup(new ObjectId().toHexString(), 'Deutsch');
				await repo.updateIfRevisionMatches(current);
				stale.reconcile([r3]);

				const result = await repo.updateReconciledIfRevisionMatches(stale);

				expect(result).toBe(false);
				const [stored] = await findStoredArrangements(userId);
				expect(stored.revision).toBe(2);
				expect(stored.ungroupedRoomIds).toEqual([r1.id, r2.id]);
			});
		});

		describe('when a read reconciles between the load and the write of a change', () => {
			it('should let the change succeed with the revision it was loaded with', async () => {
				const { userId, r1, r2, r3 } = await setup();
				const rooms = [r1, r2, r3];
				const mutation = await repo.findOrCreateByUserId(userId);
				const read = await repo.findOrCreateByUserId(userId);
				read.reconcile(rooms);
				await repo.updateReconciledIfRevisionMatches(read);
				const groupId = new ObjectId().toHexString();
				mutation.reconcile(rooms);
				mutation.createGroup(groupId, 'Deutsch');
				mutation.moveRoom({ roomId: r3.id, sourceGroupId: null, targetGroupId: groupId, beforeRoomId: null }, rooms);

				const result = await repo.updateIfRevisionMatches(mutation);

				expect(result).toBe(true);
				expect(mutation.revision).toBe(2);
				const [stored] = await findStoredArrangements(userId);
				expect(stored).toEqual(
					expect.objectContaining({
						revision: 2,
						ungroupedRoomIds: [r1.id, r2.id],
						groups: [
							expect.objectContaining({ name: 'Informatik', roomIds: [] }),
							{ id: groupId, name: 'Deutsch', collapsed: false, roomIds: [r3.id] },
						],
						items: [{ id: r1.id }, { id: r2.id }, { id: r3.id }],
					})
				);
			});
		});
	});

	describe('deleteArrangements', () => {
		describe('when the user has a grouped arrangement', () => {
			const setup = async () => {
				const room = roomArrangementRoomInfoFactory.build();
				const group = roomGroupPropsFactory.build({ roomIds: [room.id] });
				const entity = roomArrangementEntityFactory.build({
					schemaVersion: 2,
					revision: 3,
					ungroupedRoomIds: [],
					groups: [group],
					confirmGroupDeletion: true,
					items: [{ id: room.id }],
				});
				const otherEntity = roomArrangementEntityFactory.build();
				await em.persist([entity, otherEntity]).flush();
				em.clear();

				return { entity, otherEntity };
			};

			it('should delete the whole document including its groups', async () => {
				const { entity, otherEntity } = await setup();

				const result = await repo.deleteArrangements(entity.userId);

				expect(result).toEqual([entity.id]);
				expect(await findStoredArrangements(entity.userId)).toEqual([]);
				expect(await findStoredArrangements(otherEntity.userId)).toHaveLength(1);
			});
		});

		describe('when the duplicates backup of the migration contains arrangements of the user', () => {
			const backupCollection = () =>
				em.getCollection<StoredRoomArrangement>(ROOM_ARRANGEMENT_DUPLICATES_BACKUP_COLLECTION);

			const setup = async () => {
				const entity = roomArrangementEntityFactory.build();
				await em.persist(entity).flush();
				em.clear();
				const user = new ObjectId(entity.userId);
				const otherUser = new ObjectId();
				const backups = [
					{ _id: new ObjectId(), user, items: [] },
					{ _id: new ObjectId(), user, items: [] },
				];
				const otherBackup = { _id: new ObjectId(), user: otherUser, items: [] };
				await backupCollection().insertMany([...backups, otherBackup]);

				return { entity, backups, otherUser };
			};

			it('should delete them too and return their ids', async () => {
				const { entity, backups, otherUser } = await setup();

				const result = await repo.deleteArrangements(entity.userId);

				expect(result).toEqual([entity.id, ...backups.map((backup) => backup._id.toHexString())]);
				expect(
					await backupCollection()
						.find({ user: new ObjectId(entity.userId) })
						.toArray()
				).toEqual([]);
				expect(await backupCollection().find({ user: otherUser }).toArray()).toHaveLength(1);
			});
		});

		describe('when the duplicates backup collection does not exist', () => {
			const setup = async () => {
				await em.getConnection().dropCollection(ROOM_ARRANGEMENT_DUPLICATES_BACKUP_COLLECTION);
				const entity = roomArrangementEntityFactory.build();
				await em.persist(entity).flush();
				em.clear();

				return { entity };
			};

			it('should delete the arrangement without an error', async () => {
				const { entity } = await setup();

				const result = await repo.deleteArrangements(entity.userId);

				expect(result).toEqual([entity.id]);
				expect(await findStoredArrangements(entity.userId)).toEqual([]);
			});
		});
	});
});
