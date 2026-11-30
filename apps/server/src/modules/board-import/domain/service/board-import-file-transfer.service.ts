import { JwtPayloadVo } from '@infra/auth-guard';
import { FileRecordParentType, FilesStorageClientAdapter, StorageLocation } from '@infra/common-cartridge-clients';
import { Injectable } from '@nestjs/common';
import { type EntityId } from '@shared/domain/types';
import { type PlannedFileElement } from '../type';
import { BoardImportSourceHttpClientService } from './board-import-source-http-client.service';
import { type BoardImportUserSession } from './board-import-user-session';

// Sends a file of the source to the file storage as a file of a board element. See ADR 0019.
@Injectable()
export class BoardImportFileTransferService {
	constructor(
		private readonly httpClient: BoardImportSourceHttpClientService,
		private readonly filesStorageClient: FilesStorageClientAdapter
	) {}

	// Rejects with BoardImportJobRejectedError when a new attempt cannot help, and with another error when it can.
	public async transfer(
		elementId: EntityId,
		file: PlannedFileElement,
		sourceType: string,
		session: BoardImportUserSession
	): Promise<void> {
		// A stream can be read only one time, so each call loads the file from the source again.
		await session.call((token) => this.loadAndUpload(token, elementId, file, sourceType, session.signal));
	}

	private async loadAndUpload(
		token: string,
		elementId: EntityId,
		file: PlannedFileElement,
		sourceType: string,
		signal: AbortSignal
	): Promise<void> {
		const { url, name, mimeType } = file;
		const data = await this.httpClient.requestFile({ url, sourceType, signal });
		// An error of a stream that has no listener ends the process.
		data.on('error', () => undefined);

		try {
			await this.filesStorageClient.uploadStream(
				token,
				JwtPayloadVo.fromJwtToken(token).schoolId,
				StorageLocation.SCHOOL,
				elementId,
				FileRecordParentType.BOARDNODES,
				{ data, name, mimeType },
				signal
			);
		} catch (error) {
			const isStreamError = data.errored !== null;
			// When the file storage answered before it read the whole file, only an error of the stream ends the upload
			// request.
			data.destroy(new Error('Upload of the file ended'));
			if (isStreamError) {
				// The error of the stream is not passed on, because it can contain the URL of the file.
				throw new Error('File of the source not loaded');
			}
			throw error;
		} finally {
			data.destroy();
		}
	}
}
