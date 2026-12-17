/** **********************************************************
 * This is a module facade.                                  *
 * Export only what is allowed to be used externally.        *
 * Do not use wildcard exports.                              *
 * Do not export *.app.module.ts here; import them directly. *
 *********************************************************** */

export { BoardImportSourceModule } from './board-import-source.module';
export { BOARD_IMPORT_PUBLIC_API_CONFIG_TOKEN, BoardImportPublicApiConfig } from './board-import.config';
// The main server loads this facade for the public config. The exports come from the files that do not load the job
// services, because these services register the metrics of the import in each app that loads them.
export { BoardImportJob } from './domain/do';
export {
	BoardImportFileRejectedLoggableException,
	BoardImportJobRejectedError,
	BoardImportSourceTemporaryError,
} from './domain/error';
export { BoardImportFileDefinition, BoardImportSourceDefinition, BoardImportSourceReader } from './domain/interface';
export { isVisibleCssColor } from './domain/service/board-import-color';
export { BoardImportSourceRegistryService } from './domain/service/board-import-source-registry.service';
export { BoardImportSourceService } from './domain/service/board-import-source.service';
export {
	BoardImportJobLogReason,
	BoardImportSource,
	BoardImportSourceSummary,
	IntermediateAnnotation,
	IntermediateAnnotationType,
	IntermediateBackground,
	IntermediateBoard,
	IntermediateCard,
	IntermediateCardReference,
	IntermediateConnection,
	IntermediateCoordinates,
	IntermediateElement,
	IntermediateElementType,
	IntermediatePosition,
	IntermediateSection,
	IntermediateSectionWidth,
	INTERMEDIATE_CARD_REFERENCE_ATTRIBUTE,
} from './domain/type';
export {
	BoardImportSourceHttpClientService,
	BoardImportSourceResponse,
} from './domain/service/board-import-source-http-client.service';
export { BoardImportSourceReaderRegistryService } from './domain/service/board-import-source-reader-registry.service';
export {
	isJsonObject,
	JsonObject,
	parseSourceAnswer,
	toJsonObject,
	toJsonObjects,
	toOptionalNumber,
	toOptionalText,
	toText,
} from './domain/service/board-import-source-json';
