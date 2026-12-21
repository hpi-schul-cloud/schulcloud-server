import { type EntityId } from '@shared/domain/types';

export enum ConsentType {
	PRIVACY = 'privacy',
	TERMS_OF_USE = 'termsOfUse',
}

export interface ConsentDocument {
	id: EntityId;
	title: string;
	publishedAt: Date;
	isSchoolDocument: boolean;
}

export interface ConsentDocumentFile {
	title: string;
	data: Buffer;
}
