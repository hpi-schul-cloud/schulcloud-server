/** **********************************************************
 * This is a module facade.                                  *
 * Export only what is allowed to be used externally.        *
 * Do not use wildcard exports.                              *
 * Do not export *.app.module.ts here; import them directly. *
 *********************************************************** */

export { HelpDocumentEntity } from './entity';
export { HelpDocumentsApiModule } from './help-documents-api.module';
export { HelpDocumentsModule } from './help-documents.module';
