import { JwtPayloadVo } from '@infra/auth-guard';
import { FileRecordParentType, FilesStorageClientAdapter, StorageLocation } from '@infra/common-cartridge-clients';
import { HttpStatus, Injectable } from '@nestjs/common';
import { type EntityId } from '@shared/domain/types';
import { isAxiosError } from 'axios';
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

	// Returns false when the file storage refuses the file for good, for example because it is too large.
	// Rejects with BoardImportJobRejectedError when a new attempt cannot help, and with another error when it can.
	public async transfer(
		elementId: EntityId,
		file: PlannedFileElement,
		sourceType: string,
		session: BoardImportUserSession
	): Promise<boolean> {
		try {
			// A stream can be read only one time, so each call loads the file from the source again.
			await session.call((token) => this.loadAndUpload(token, elementId, file, sourceType, session.signal));
		} catch (error) {
			if (!this.isRefusedForGood(error)) {
				throw error;
			}

			return false;
		}

		return true;
	}

	// Transfers the file only if the element does not have it from an attempt before. Returns the same as transfer.
	// An upload that stopped can leave a file without content behind. While it exists, the file storage gives a new
	// file with the same name another name.
	public async transferIfMissing(
		elementId: EntityId,
		file: PlannedFileElement,
		sourceType: string,
		session: BoardImportUserSession
	): Promise<boolean> {
		const records = await session.call((token) =>
			this.filesStorageClient.list(
				token,
				JwtPayloadVo.fromJwtToken(token).schoolId,
				StorageLocation.SCHOOL,
				elementId,
				FileRecordParentType.BOARDNODES
			)
		);
		const hasFile = records.some((record) => record.isUploading !== true);
		if (hasFile) {
			return true;
		}

		for (const record of records) {
			await session.call((token) => this.deleteFileIfExists(token, record.id));
		}

		const isTransferred = await this.transfer(elementId, file, sourceType, session);

		return isTransferred;
	}

	// The file storage can remove the record of a stopped upload itself, also between the list and this request.
	private async deleteFileIfExists(token: string, fileRecordId: EntityId): Promise<void> {
		try {
			await this.filesStorageClient.deleteFile(token, fileRecordId);
		} catch (error) {
			const isAlreadyDeleted = isAxiosError(error) && error.response?.status === HttpStatus.NOT_FOUND;
			if (!isAlreadyDeleted) {
				throw error;
			}
		}
	}

	// The user session handles 401 and 403. With 408 and 429, a new attempt can succeed.
	private isRefusedForGood(error: unknown): boolean {
		const status = isAxiosError(error) ? error.response?.status : undefined;
		const isRefusedForGood =
			status !== undefined &&
			status >= 400 &&
			status < 500 &&
			![
				HttpStatus.UNAUTHORIZED,
				HttpStatus.FORBIDDEN,
				HttpStatus.REQUEST_TIMEOUT,
				HttpStatus.TOO_MANY_REQUESTS,
			].includes(status);

		return isRefusedForGood;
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
