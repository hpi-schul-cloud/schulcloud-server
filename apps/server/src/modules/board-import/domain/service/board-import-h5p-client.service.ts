import { HttpService } from '@nestjs/axios';
import { Inject, Injectable } from '@nestjs/common';
import { type EntityId } from '@shared/domain/types';
import FormDataReadable from 'form-data';
import { type Readable } from 'node:stream';
import { BOARD_IMPORT_H5P_CONFIG_TOKEN, BoardImportH5pConfig } from '../../board-import.config';

const API_PATH = '/api/v3/h5p-editor';
// The H5P service accepts an upload only with this extension.
const UPLOAD_FILE_NAME = 'content.h5p';
const PARENT_TYPE = 'board-element';
// The answer to an upload has the parameters of the content. The H5P service saves only smaller parameters.
const MAX_RESPONSE_SIZE_IN_BYTES = 8388608;

// The content of an H5P file as the H5P service gives it after the upload. The files of the content are in the
// temporary storage of the user in the H5P service.
export interface BoardImportH5pPackage {
	// The name and the version of the main library, for example "H5P.Flashcards 1.7".
	library: string;
	params: unknown;
	metadata: Record<string, unknown>;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const isVersionPart = (value: unknown): value is string | number =>
	typeof value === 'string' || typeof value === 'number';

const findMainLibrary = (metadata: Record<string, unknown>): string | undefined => {
	const { mainLibrary, preloadedDependencies } = metadata;
	const dependencies: unknown[] = Array.isArray(preloadedDependencies) ? preloadedDependencies : [];
	const dependency = dependencies.filter(isRecord).find((entry) => entry.machineName === mainLibrary);
	if (typeof mainLibrary !== 'string' || dependency === undefined) {
		return undefined;
	}
	const { majorVersion, minorVersion } = dependency;
	const library =
		isVersionPart(majorVersion) && isVersionPart(minorVersion)
			? `${mainLibrary} ${majorVersion}.${minorVersion}`
			: undefined;

	return library;
};

// Sends the requests of the H5P editor of the client to the H5P service. See ADR 0029.
@Injectable()
export class BoardImportH5pClientService {
	constructor(
		private readonly httpService: HttpService,
		@Inject(BOARD_IMPORT_H5P_CONFIG_TOKEN) private readonly config: BoardImportH5pConfig
	) {}

	// Sends the file as a stream. The size must be exact, because clammit refuses a body of unknown size. Rejects when
	// the H5P service does not accept the file, for example because a library of the content is not installed, and when
	// the stream of the file fails.
	public async uploadPackage(
		jwt: string,
		data: Readable,
		sizeInBytes: number,
		signal: AbortSignal
	): Promise<BoardImportH5pPackage> {
		const formData = new FormDataReadable();
		formData.append('h5p', data, { filename: UPLOAD_FILE_NAME, knownLength: sizeInBytes });
		// The form data passes on an error of the stream only after it starts to send that stream.
		const streamFailure = new AbortController();
		data.once('error', () => streamFailure.abort());

		const response = await this.httpService.axiosRef.post<unknown>(
			this.buildUrl('ajax?action=library-upload'),
			formData,
			{
				headers: { ...formData.getHeaders(), Authorization: `Bearer ${jwt}` },
				// A redirect needs the body a second time, so axios would keep the body in memory.
				maxRedirects: 0,
				maxContentLength: MAX_RESPONSE_SIZE_IN_BYTES,
				signal: AbortSignal.any([signal, streamFailure.signal]),
			}
		);
		const h5pPackage = this.parsePackage(response.data);

		return h5pPackage;
	}

	// Saves the uploaded content as the content of a board element. The H5P service checks that the user can change
	// the element. Resolves with the ID of the content.
	public async createContent(
		jwt: string,
		elementId: EntityId,
		h5pPackage: BoardImportH5pPackage,
		signal: AbortSignal
	): Promise<EntityId> {
		const { library, params, metadata } = h5pPackage;
		const body = { library, params: { params, metadata }, parentType: PARENT_TYPE, parentId: elementId };

		const response = await this.httpService.axiosRef.post<unknown>(this.buildUrl('edit'), body, {
			headers: { Authorization: `Bearer ${jwt}` },
			maxRedirects: 0,
			signal,
		});
		const contentId = isRecord(response.data) ? response.data.contentId : undefined;
		if (typeof contentId !== 'string') {
			throw new TypeError('The H5P service gave no content ID');
		}

		return contentId;
	}

	private buildUrl(path: string): string {
		const url = new URL(`${API_PATH}/${path}`, this.config.serviceBaseUrl);

		return url.toString();
	}

	private parsePackage(responseData: unknown): BoardImportH5pPackage {
		const data = isRecord(responseData) ? responseData.data : undefined;
		const metadata = isRecord(data) ? data.h5p : undefined;
		const library = isRecord(metadata) ? findMainLibrary(metadata) : undefined;
		if (!isRecord(data) || !isRecord(metadata) || library === undefined || data.content === undefined) {
			throw new Error('The H5P service gave no content');
		}
		const h5pPackage = { library, params: data.content, metadata };

		return h5pPackage;
	}
}
