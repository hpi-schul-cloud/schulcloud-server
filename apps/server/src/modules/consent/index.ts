/** **********************************************************
 * This is a module facade.                                  *
 * Export only what is allowed to be used externally.        *
 * Do not use wildcard exports.                              *
 * Do not export *.app.module.ts here; import them directly. *
 *********************************************************** */

export { ConsentApiModule } from './consent-api.module';
export { ConsentModule } from './consent.module';
export { Base64FileEntity, ConsentVersionEntity } from './entity';
