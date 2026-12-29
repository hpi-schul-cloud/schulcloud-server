import type { MikroORM } from '@mikro-orm/core';
import { ENTITIES as BOARD_IMPORT_ENTITIES } from '@modules/board-import/board-import.entity.imports';
import { ENTITIES as SERVER_ENTITIES } from '@modules/server/server.entity.imports';
import { setupEntities } from '@testing/database';
import { ENTITIES as MANAGEMENT_ENTITIES } from './management.entity.imports';

interface IndexLike {
	properties?: unknown;
	name?: unknown;
	options?: unknown;
}

interface MetaLike {
	className: string;
	collection?: string;
	indexes?: IndexLike[];
	uniques?: IndexLike[];
	properties: Record<string, { name: string; fieldNames?: string[] }>;
}

const describeIndexes = (indexes: IndexLike[] = []): string[] =>
	indexes.map(({ properties, name, options }) => JSON.stringify({ properties, name, options })).sort();

const describeMeta = (meta: MetaLike): unknown => {
	return {
		collection: meta.collection,
		fields: Object.values(meta.properties)
			.map((prop) => `${prop.name} -> ${(prop.fieldNames ?? []).join(', ')}`)
			.sort(),
		indexes: describeIndexes(meta.indexes),
		uniques: describeIndexes(meta.uniques),
	};
};

// Guards the MikroORM upgrade: the mapping between entities and stored documents must not change.
describe('entity metadata', () => {
	let orm: MikroORM;

	beforeAll(async () => {
		orm = await setupEntities([...new Set([...SERVER_ENTITIES, ...MANAGEMENT_ENTITIES, ...BOARD_IMPORT_ENTITIES])]);
	});

	afterAll(async () => {
		await orm.close();
	});

	it('should keep collections, field names and indexes', () => {
		// getAll() returns an object in MikroORM 6 and a Map in MikroORM 7
		const all: unknown = orm.getMetadata().getAll();
		const metas = (all instanceof Map ? [...all.values()] : Object.values(all as object)) as MetaLike[];

		const mapping = Object.fromEntries(metas.map((meta) => [meta.className, describeMeta(meta)]));

		expect(mapping).toMatchSnapshot();
	});
});
