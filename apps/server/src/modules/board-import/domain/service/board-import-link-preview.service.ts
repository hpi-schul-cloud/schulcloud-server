import { JwtPayloadVo } from '@infra/auth-guard';
import {
	FileRecordParentType,
	FilesStorageClientAdapter,
	type LinkElementContentBody,
	type MetaTagExtractorResponse,
	MetaTagsClientAdapter,
	PreviewStatus,
	StorageLocation,
} from '@infra/common-cartridge-clients';
import { Logger } from '@infra/logger';
import { HttpStatus, Injectable } from '@nestjs/common';
import { type EntityId } from '@shared/domain/types';
import { type AxiosError, isAxiosError } from 'axios';
import { basename } from 'node:path';
import { BoardImportJobRejectedError } from '../error';
import { BoardImportJobLogReason } from '../type';
import { type BoardImportUserSession } from './board-import-user-session';

type LinkMetaTags = Pick<MetaTagExtractorResponse, 'title' | 'description' | 'originalImageUrl'>;

const PREVIEW_PROTOCOLS = new Set(['http:', 'https:']);
const NO_META_TAGS: LinkMetaTags = { title: '', description: '' };
// The link element of the client loads the preview image with the same values.
const IMAGE_REQUEST_HEADERS = { 'User-Agent': 'Embed Request User Agent' };
const IMAGE_FALLBACK_NAME = 'file';
const IMAGE_OUTPUT_FORMAT = 'image/webp';
// A slow link target must not use up the maximum duration of the job.
const PREVIEW_REQUEST_TIMEOUT_MS = 15_000;

enum LinkPreviewRequest {
	META_TAGS = 'meta-tags',
	IMAGE_UPLOAD = 'image-upload',
}

// Builds the content of a link element with its preview. See ADR 0017.
// The preview is optional: without it, the link element has only the address.
@Injectable()
export class BoardImportLinkPreviewService {
	constructor(
		private readonly filesStorageClient: FilesStorageClientAdapter,
		private readonly metaTagsClient: MetaTagsClientAdapter,
		private readonly logger: Logger
	) {}

	public async buildLinkContent(
		elementId: EntityId,
		url: string,
		session: BoardImportUserSession
	): Promise<LinkElementContentBody['content']> {
		const { title, description, originalImageUrl } = await this.findMetaTags(url, session);
		const imageUrl = originalImageUrl ? await this.findImageUrl(elementId, originalImageUrl, session) : undefined;
		const content = { url, title, description, imageUrl: imageUrl ?? '', originalImageUrl: originalImageUrl ?? '' };

		return content;
	}

	private async findMetaTags(url: string, session: BoardImportUserSession): Promise<LinkMetaTags> {
		if (!PREVIEW_PROTOCOLS.has(new URL(url).protocol)) {
			return NO_META_TAGS;
		}

		const metaTags = await this.callOptional(LinkPreviewRequest.META_TAGS, () =>
			session.call((token) => this.metaTagsClient.getMetaTags(token, url, PREVIEW_REQUEST_TIMEOUT_MS))
		);

		return metaTags ?? NO_META_TAGS;
	}

	// The file storage loads the image and stores it as a file of the link element.
	private async findImageUrl(
		elementId: EntityId,
		originalImageUrl: string,
		session: BoardImportUserSession
	): Promise<string | undefined> {
		const fileName = basename(new URL(originalImageUrl).pathname) || IMAGE_FALLBACK_NAME;
		const fileRecord = await this.callOptional(LinkPreviewRequest.IMAGE_UPLOAD, () =>
			session.call((token) =>
				this.filesStorageClient.uploadFromUrl(
					token,
					JwtPayloadVo.fromJwtToken(token).schoolId,
					StorageLocation.SCHOOL,
					elementId,
					FileRecordParentType.BOARDNODES,
					{ url: originalImageUrl, fileName, headers: IMAGE_REQUEST_HEADERS },
					PREVIEW_REQUEST_TIMEOUT_MS
				)
			)
		);
		if (fileRecord?.previewStatus !== PreviewStatus.PREVIEW_POSSIBLE) {
			return undefined;
		}

		const imageUrl = `${fileRecord.url.replace('download', 'preview')}?outputFormat=${IMAGE_OUTPUT_FORMAT}`;

		return imageUrl;
	}

	// Resolves with undefined when the API rejects the request or does not answer.
	// A 401 is not optional: the attempt has no valid token then, see ADR 0011.
	private async callOptional<T>(requestName: LinkPreviewRequest, request: () => Promise<T>): Promise<T | undefined> {
		try {
			const result = await request();

			return result;
		} catch (error) {
			if (!this.isOptionalFailure(error)) {
				throw error;
			}
			this.logFailedRequest(requestName, error);

			return undefined;
		}
	}

	private isOptionalFailure(error: unknown): error is AxiosError | BoardImportJobRejectedError {
		// The session reports a repeated 403 with this error.
		if (error instanceof BoardImportJobRejectedError) {
			return error.reason === BoardImportJobLogReason.BOARD_API_FORBIDDEN;
		}

		const isOptionalFailure = isAxiosError(error) && error.response?.status !== HttpStatus.UNAUTHORIZED;

		return isOptionalFailure;
	}

	// The data must not contain the address of the link, see ADR 0017.
	private logFailedRequest(request: LinkPreviewRequest, error: AxiosError | BoardImportJobRejectedError): void {
		const cause =
			error instanceof BoardImportJobRejectedError
				? { reason: error.reason }
				: { status: error.response?.status, code: error.code };
		this.logger.warning('Board import link preview request failed', { request, ...cause });
	}
}
