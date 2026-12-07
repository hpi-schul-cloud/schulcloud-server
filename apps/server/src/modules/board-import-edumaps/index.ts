/** **********************************************************
 * This is a module facade.                                  *
 * Export only what is allowed to be used externally.        *
 * Do not use wildcard exports.                              *
 * Do not export *.app.module.ts here; import them directly. *
 *********************************************************** */

export {
	BOARD_IMPORT_EDUMAPS_EXPORT_MAX_SIZE_IN_BYTES,
	BOARD_IMPORT_EDUMAPS_SOURCE_TYPE,
} from './board-import-edumaps.constants';
export { BoardImportEdumapsReaderModule } from './board-import-edumaps-reader.module';
export { BoardImportEdumapsModule } from './board-import-edumaps.module';
