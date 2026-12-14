/** **********************************************************
 * This is a module facade.                                  *
 * Export only what is allowed to be used externally.        *
 * Do not use wildcard exports.                              *
 * Do not export *.app.module.ts here; import them directly. *
 *********************************************************** */

export {
	FileStorageType,
	InstanceFeature,
	School,
	SchoolFactory,
	SchoolFeature,
	SchoolPermissions,
	type StoredSchoolPermissions,
	SchoolService,
	SchoolYearService,
} from './domain';
export { SchoolYearEntityMapper } from './repo';
export { SchoolModule } from './school.module';
