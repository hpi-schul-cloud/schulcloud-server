import { JwtPayloadVo } from '@infra/auth-guard';
import { FileRecordParentType, FilesStorageClientAdapter, StorageLocation } from '@infra/common-cartridge-clients';
import { Injectable } from '@nestjs/common';
import { type EntityId } from '@shared/domain/types';
import { BoardImportSourceHttpClientService } from './board-import-source-http-client.service';
import { type BoardImportUserSession } from './board-import-user-session';

export interface BoardImportFileTransfer {
	elementId: EntityId;
	url: string;
	name: string;
	mimeType?: string;
	sourceType: string;
}

// The file storage takes a file part without a name as a text field.
const FILE_NAME_FALLBACK = 'file';

// Sends a file of the source to the file storage as a file of a board element. See ADR 0019.
// The content goes through the worker as a stream. The worker does not keep it in memory or on a disk.
@Injectable()
export class BoardImportFileTransferService {
	constructor(
		private readonly httpClient: BoardImportSourceHttpClientService,
		private readonly filesStorageClient: FilesStorageClientAdapter
	) {}

	// Rejects with BoardImportJobRejectedError when a new attempt cannot help, and with another error when it can.
	public async transfer(transfer: BoardImportFileTransfer, session: BoardImportUserSession): Promise<void> {
		// A stream can be read only one time, so each call loads the file from the source again.
		await session.call((token) => this.loadAndUpload(token, transfer, session.signal));
	}

	private async loadAndUpload(token: string, transfer: BoardImportFileTransfer, signal: AbortSignal): Promise<void> {
		const { elementId, url, name, mimeType, sourceType } = transfer;
		const data = await this.httpClient.requestFile({ url, sourceType, signal });
		const sourceFailure = new AbortController();
		// The upload does not see an error of the source stream, so it would wait for more data.
		data.on('error', () => sourceFailure.abort());

		try {
			await this.filesStorageClient.uploadStream(
				token,
				JwtPayloadVo.fromJwtToken(token).schoolId,
				StorageLocation.SCHOOL,
				elementId,
				FileRecordParentType.BOARDNODES,
				{ data, name: name === '' ? FILE_NAME_FALLBACK : name, mimeType },
				AbortSignal.any([signal, sourceFailure.signal])
			);
		} catch (error) {
			if (sourceFailure.signal.aborted) {
				// The error of the stream is not passed on, because it can contain the URL of the file.
				throw new Error('File of the source not loaded');
			}
			throw error;
		} finally {
			data.destroy();
		}
	}
}
