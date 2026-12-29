# MikroORM 6.6.20 → 7.2.15: Goal and Plan

Summary of the detailed plan in [mikro-orm-v7/](./mikro-orm-v7/) (German). Ticket: SVSDEV-366.

## Goal

Run MikroORM 7.2.15. Stored data, indexes and API responses stay the same. No new features are adopted.

Fixed constraints:

- The project stays CommonJS (no `"type": "module"`). Legacy decorators and Jest stay.
- Mongoose 9 and `@socket.io/mongo-adapter` are out of scope.
- Rollback is a redeploy of the previous version, because the data format does not change. Ship no new DB migrations until PR 4 runs stable.

## Steps

Four PRs, each based on the previous one, merged via squash. Only the last commit of each PR must build.

| PR | Content | MikroORM | Size |
|---|---|---|---|
| 1 | Safety net tests | v6 | 6 test files |
| 2 | TypeScript and Jest for ESM-only packages | v6 | ~20 files |
| 3 | Replace removed APIs, IDs at the Feathers boundary | v6 | ~50 files |
| 4 | The upgrade | v7 | ~105 files by script, ~25 by hand |

### PR 1: Safety net

- `entity-metadata.spec.ts` snapshots collection, field names and indexes of all entities. The snapshot must never change during the upgrade.
- Targeted tests for known risks: seed import stores `_id` as ObjectId, course with classes and groups via Feathers (Mocha), `AccountRepo.saveAll` and `BoardNodeRepo` with changed entities.

### PR 2: TypeScript and Jest

- `tsconfig.json`: `module`/`moduleResolution` → `nodenext`. TypeScript still emits `require(...)`.
- Fix six resulting type errors, including the deep import `@mikro-orm/mongodb/node_modules/mongodb`.
- Twelve enum fields get `@Enum({ type: 'string', runtimeType: 'string' })`, because `isolatedModules` hides imported enum types.
- Jest: `tsconfig.spec.json` with `isolatedModules`, remove the Babel transforms, run Jest with `--experimental-vm-modules` (scripts, CI, VS Code).
- Add `nest:typecheck` to CI, since ts-jest no longer type-checks.

### PR 3: Preparation on v6

1. Relations reference classes instead of strings (`'User'` → `() => User`).
2. Queries use entity classes instead of names (`'BoardNodeEntity'` → `BoardNodeEntity`).
3. Collection access via `getConnection().getDb().collection(...)`.
4. `getSchemaGenerator()`/`getMigrator()` → `orm.schema`/`orm.migrator`.
5. Small fixes: `ObjectId` import in a migration, `new ObjectId(10)`, a cast in `BaseRepo`.
6. Legacy code takes `ObjectId` from Mongoose instead of `bson`.
7. Feathers passes only strings to Nest services. Check all 35 calls. The group path in the course hooks is live in production for `nbc` (`FEATURE_GROUPS_IN_COURSE_ENABLED`).
8. Explicit `em.persist()` where a query relies on a previous change, because v7 no longer auto-flushes before queries.

This PR can go to production on its own, so boundary errors do not coincide with the upgrade.

### PR 4: Upgrade

1. Install exact versions of `@mikro-orm/*` 7.2.15, `@mikro-orm/nestjs` 7.1.0 and `bson@^7.4.0`. Always pin versions, `latest` is 8.x.
2. Move decorator imports to `@mikro-orm/decorators/legacy` by script.
3. Add `metadataProvider: ReflectMetadataProvider` to all three configs.
4. Apply renamed APIs (`clear()`, `getPending()`, `createInitial()`, `MigrationInfo`, `getByClassName`).
5. Fix the remaining type errors.

Acceptance: typecheck, build and lint clean, Jest and Mocha at least as many passing tests as before, PR 1 snapshot unchanged, `migrations.yml` green. The ~260 Jest suites with DB and Mocha did not run in the trial upgrade and are the main acceptance.

Staging (by a human): clarify the IONOS MongoDB version, test the Feathers boundary flows with `FEATURE_GROUPS_IN_COURSE_ENABLED=true`, export and import of seed data, a backward compatibility test with the old version, and check logs for `BSONVersionError`.

## Main risks

- **BSON versions (F1, F2):** Mongoose stays on bson 6 while MikroORM v7 uses bson 7. Passing an ObjectId across causes `BSONVersionError`.
- **Missing `metadataProvider` (F3):** entities fail to load.
- **Enum fields (F5):** without explicit types they are treated as numbers.
- **No auto-flush (F6):** queries may see stale values.
- **MongoDB driver CVE GHSA-qmhq-mh7j-xr7c:** PR 4 fixes only MikroORM's driver. Mongoose 8 and the socket.io adapter still use affected drivers on the same `DB_URL`.

## Follow-ups (separate PRs)

1. Mongoose 9, then both sides use bson 7 and F1 is gone.
2. `MongoIoAdapter` and `@socket.io/mongo-adapter` on a MongoDB driver ≥ 7.8.0.
3. Delete `docs/mikro-orm-v7/`. The PR 1 test can stay.
