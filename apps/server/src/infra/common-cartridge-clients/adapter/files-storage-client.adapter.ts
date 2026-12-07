import { AxiosErrorLoggable } from '@infra/error';
import { Logger } from '@infra/logger';
import { HttpService } from '@nestjs/axios';
import { Inject, Injectable } from '@nestjs/common';
import { AxiosError } from 'axios';
import FormDataReadable from 'form-data';
import { Readable, Stream } from 'node:stream';
import util from 'node:util';
import { lastValueFrom } from 'rxjs';
import {
	FILE_STORAGE_CLIENT_CONFIG_TOKEN,
	InternalFilesStorageClientConfig,
} from '../common-cartridge-clients.configs';
import {
	FileApi,
	FileRecordParentType,
	FileRecordResponse,
	type FileUrlParams,
	StorageLocation,
} from '../fs-generated';
import { GenericFileStorageLoggable } from '../loggables';
import { AdapterUtils } from './adapter.utils';

const FILE_NAME_FALLBACK = 'file';
const PATH_SEPARATORS = /[/\\]/g;
const LINE_BREAK = /[\r\n]/;

@Injectable()
export class FilesStorageClientAdapter {
	constructor(
		private readonly logger: Logger,
		// these should be removed when the generated client supports downloading files as arraybuffer
		private readonly httpService: HttpService,
		@Inject(FILE_STORAGE_CLIENT_CONFIG_TOKEN) public readonly config: InternalFilesStorageClientConfig,
		private readonly fileApi: FileApi
	) {
		this.logger.setContext(FilesStorageClientAdapter.name);
	}

	public async list(
		jwt: string,
		storageLocationId: string,
		storageLocation: StorageLocation,
		parentId: string,
		parentType: FileRecordParentType
	): Promise<FileRecordResponse[]> {
		const response = await this.fileApi.list(
			storageLocationId,
			storageLocation,
			parentId,
			parentType,
			undefined,
			undefined,
			AdapterUtils.createAxiosConfigForJwt(jwt)
		);
		const { data } = response;

		return data.data;
	}

	public async getFileRecord(jwt: string, fileRecordId: string): Promise<FileRecordResponse> {
		const response = await this.fileApi.getFileRecord(fileRecordId, AdapterUtils.createAxiosConfigForJwt(jwt));
		const { data } = response;

		return data;
	}

	public async getStream(jwt: string, fileRecordId: string, fileName: string): Promise<Stream | null> {
		try {
			// Originally used with arraybuffer type:
			// INFO: we need to stream the file from the files storage service without using the generated client,
			// because the generated client does not support downloading files as streams. Otherwise files with
			// binary content would be corrupted like pdfs, zip files, etc. Setting the responseType to 'stream'
			// will not work with the generated client.
			// const response = await this.api.download(fileRecordId, fileName, undefined, {
			// 	responseType: 'stream',
			// });

			const url = new URL(`/api/v3/file/download/${fileRecordId}/${fileName}`, this.config.basePath);
			const observable = this.httpService.get(url.toString(), {
				responseType: 'stream',
				headers: {
					Authorization: `Bearer ${jwt}`,
				},
			});

			const response = await lastValueFrom(observable);
			return FilesStorageClientAdapter.isStream(response.data) ? response.data : null;
		} catch (error: unknown) {
			if (error instanceof AxiosError) {
				this.logger.error(new AxiosErrorLoggable(error, 'FilesStorageClientAdapter.getStream'));
			} else {
				this.logger.error(
					new GenericFileStorageLoggable(`An unknown error occurred in FilesStorageClientAdapter.getStream`, {
						error: util.inspect(error),
					})
				);
			}

			return null;
		}
	}

	private static isStream(obj: unknown): obj is Stream {
		return obj !== null && typeof obj === 'object' && 'pipe' in obj && typeof obj.pipe === 'function';
	}

	public async upload(
		jwt: string,
		storageLocationId: string,
		storageLocation: StorageLocation,
		parentId: string,
		parentType: FileRecordParentType,
		file: File
	): Promise<FileRecordResponse | null> {
		try {
			// INFO: we need to upload the file to the files storage service without using the generated client,
			// because the generated client does not support uploading files as FormData. Otherwise files with
			// binary content would be corrupted like pdfs, zip files, etc.

			const formData = new FormData();

			formData.append('storageLocationId', storageLocationId);
			formData.append('storageLocation', storageLocation);
			formData.append('parentId', parentId);
			formData.append('parentType', parentType);
			formData.append('file', file);

			const url = new URL(
				`/api/v3/file/upload/${storageLocation}/${storageLocationId}/${parentType}/${parentId}`,
				this.config.basePath
			);

			const observable = this.httpService.post(url.toString(), formData, {
				headers: {
					Authorization: `Bearer ${jwt}`,
				},
			});
			const response = await lastValueFrom(observable);

			return response.data as FileRecordResponse;
		} catch (error: unknown) {
			if (error instanceof AxiosError) {
				this.logger.error(new AxiosErrorLoggable(error, 'FilesStorageClientAdapter.upload'));
			} else {
				this.logger.error(
					new GenericFileStorageLoggable(`An unknown error occurred in FilesStorageClientAdapter.upload`, {
						error: util.inspect(error),
					})
				);
			}

			return null;
		}
	}

	public async uploadTempFile(
		jwt: string,
		storageLocationId: string,
		storageLocation: StorageLocation,
		parentId: string,
		parentType: FileRecordParentType,
		file: Readable | Buffer,
		fileName: string
	): Promise<FileRecordResponse | null> {
		try {
			// INFO: We bypass the generated client to support streaming directly without buffering.
			// The generated client expects a File type which would require loading everything into memory.
			// Using form-data package allows us to stream the data directly to the target server.
			const formData = new FormDataReadable();
			formData.append('file', file, { filename: fileName });

			const url = new URL(
				`/api/v3/file/temp/upload/${storageLocation}/${storageLocationId}/${parentType}/${parentId}`,
				this.config.basePath
			);

			const observable = this.httpService.post<FileRecordResponse>(url.toString(), formData, {
				headers: {
					...formData.getHeaders(),
					Authorization: `Bearer ${jwt}`,
				},
			});

			const response = await lastValueFrom(observable);

			return response.data;
		} catch (error: unknown) {
			if (error instanceof AxiosError) {
				this.logger.error(new AxiosErrorLoggable(error, 'FilesStorageClientAdapter.uploadTempFile'));
			} else {
				this.logger.error(
					new GenericFileStorageLoggable(`An unknown error occurred in FilesStorageClientAdapter.uploadTempFile`, {
						error: util.inspect(error),
					})
				);
			}

			return null;
		}
	}

	// Sends the file as a stream and does not keep it in memory. Rejects when the upload fails, also when the stream
	// of the file fails.
	public async uploadStream(
		jwt: string,
		storageLocationId: string,
		storageLocation: StorageLocation,
		parentId: string,
		parentType: FileRecordParentType,
		file: { data: Readable; name: string; mimeType?: string },
		signal?: AbortSignal
	): Promise<FileRecordResponse> {
		const formData = new FormDataReadable();
		// The file storage keeps only the part of a name after the last slash or backslash, and it takes a file part
		// without a name as a text field.
		const safeName = file.name.replace(PATH_SEPARATORS, '_');
		const filename = safeName === '' ? FILE_NAME_FALLBACK : safeName;
		// The form data does not escape the type, so a line break in it would add lines to the header of the part.
		const contentType = file.mimeType !== undefined && !LINE_BREAK.test(file.mimeType) ? file.mimeType : undefined;
		formData.append('file', file.data, { filename, contentType });
		// The form data passes on an error of the stream only after it starts to send that stream. The abort also ends
		// the request before that.
		const streamFailure = new AbortController();
		file.data.once('error', () => streamFailure.abort());
		const signals = signal ? [signal, streamFailure.signal] : [streamFailure.signal];

		const url = new URL(
			`/api/v3/file/upload/${storageLocation}/${storageLocationId}/${parentType}/${parentId}`,
			this.config.basePath
		);

		const observable = this.httpService.post<FileRecordResponse>(url.toString(), formData, {
			headers: {
				...formData.getHeaders(),
				Authorization: `Bearer ${jwt}`,
			},
			// A redirect needs the body a second time, so axios would keep the body in memory.
			maxRedirects: 0,
			signal: AbortSignal.any(signals),
		});
		const response = await lastValueFrom(observable);

		return response.data;
	}

	public async uploadFromUrl(
		jwt: string,
		storageLocationId: string,
		storageLocation: StorageLocation,
		parentId: string,
		parentType: FileRecordParentType,
		fileUrlParams: FileUrlParams,
		timeoutMs?: number
	): Promise<FileRecordResponse> {
		const response = await this.fileApi.uploadFromUrl(
			storageLocationId,
			storageLocation,
			parentId,
			parentType,
			fileUrlParams,
			{ ...AdapterUtils.createAxiosConfigForJwt(jwt), timeout: timeoutMs }
		);

		return response.data;
	}

	public async deleteFile(jwt: string, fileRecordId: string): Promise<void> {
		await this.fileApi.deleteFile(fileRecordId, AdapterUtils.createAxiosConfigForJwt(jwt));
	}
}
