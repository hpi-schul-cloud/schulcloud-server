import { EtherpadClientAdapter } from '@infra/etherpad-client';
import { Logger } from '@infra/logger';
import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { GetCollaborativeTextEditorForParentParams } from '../api/dto/get-collaborative-text-editor-for-parent.params';
import {
	COLLABORATIVE_TEXT_EDITOR_CONFIG_TOKEN,
	CollaborativeTextEditorConfig,
} from '../collaborative-text-editor.config';
import { CollaborativeTextEditor } from '../domain/do/collaborative-text-editor';

@Injectable()
export class CollaborativeTextEditorService {
	constructor(
		private readonly collaborativeTextEditorAdapter: EtherpadClientAdapter,
		@Inject(COLLABORATIVE_TEXT_EDITOR_CONFIG_TOKEN)
		private readonly config: CollaborativeTextEditorConfig,
		private logger: Logger
	) {
		this.logger.setContext(CollaborativeTextEditorService.name);
	}

	public async getOrCreateCollaborativeTextEditor(
		userId: string,
		userName: string,
		params: GetCollaborativeTextEditorForParentParams
	): Promise<CollaborativeTextEditor> {
		const sessionExpiryDate = this.buildSessionExpiryDate();
		const durationThreshold = this.config.cookieReleaseThreshold;
		const { parentId } = params;

		const groupId = await this.collaborativeTextEditorAdapter.getOrCreateGroupId(parentId);
		const padId = await this.collaborativeTextEditorAdapter.getOrCreateEtherpadId(groupId, parentId);
		const authorId = await this.collaborativeTextEditorAdapter.getOrCreateAuthorId(userId, userName);
		const sessionId = await this.collaborativeTextEditorAdapter.getOrCreateSessionId(
			groupId,
			authorId,
			parentId,
			sessionExpiryDate,
			durationThreshold
		);

		const url = this.buildPath(padId);

		return {
			sessionId,
			url: url.toString(),
			path: url.pathname,
			sessionExpiryDate,
		};
	}

	// An editor that has a pad is rejected. Etherpad cannot create a pad with content in one call, so a user who opens
	// the new pad before setHtml can lose what they type in that short time.
	public async createCollaborativeTextEditorWithHtml(parentId: string, html: string): Promise<void> {
		const groupId = await this.collaborativeTextEditorAdapter.getOrCreateGroupId(parentId);
		const padId = await this.collaborativeTextEditorAdapter.createEtherpad(groupId, parentId);

		if (padId === undefined) {
			throw new ConflictException('The collaborative text editor has a pad already');
		}

		try {
			await this.collaborativeTextEditorAdapter.setHtml(padId, html);
		} catch (error) {
			await this.deletePadAfterFailedSetHtml(padId, parentId);

			throw error;
		}
	}

	// Without the empty pad, a new call can set the HTML.
	private async deletePadAfterFailedSetHtml(padId: string, parentId: string): Promise<void> {
		try {
			await this.collaborativeTextEditorAdapter.deletePad(padId);
		} catch (error) {
			this.logger.error('Could not delete the pad after setting its HTML failed', { padId, parentId, error });
		}
	}

	public async getSessionIdsOfAuthor(userId: string): Promise<string[]> {
		const authorId = await this.collaborativeTextEditorAdapter.getOrCreateAuthorId(userId);
		const sessionIds = await this.collaborativeTextEditorAdapter.listSessionIdsOfAuthor(authorId);

		return sessionIds;
	}

	public async deleteCollaborativeTextEditorByParentId(parentId: string): Promise<void> {
		const groupId = await this.collaborativeTextEditorAdapter.getOrCreateGroupId(parentId);

		await this.collaborativeTextEditorAdapter.deleteGroup(groupId);
	}

	public async deleteSessionsByUser(userId: string): Promise<void> {
		const authorId = await this.collaborativeTextEditorAdapter.getOrCreateAuthorId(userId);
		const sessionIds = await this.collaborativeTextEditorAdapter.listSessionIdsOfAuthor(authorId);

		const promises = sessionIds.map((sessionId) => this.collaborativeTextEditorAdapter.deleteSession(sessionId));

		await Promise.all(promises);
	}

	private buildSessionExpiryDate(): Date {
		const cookieExpiresMilliseconds = this.config.cookieExpiresInSeconds * 1000;
		const sessionCookieExpiryDate = new Date(Date.now() + cookieExpiresMilliseconds);

		return sessionCookieExpiryDate;
	}

	private buildPath(editorId: string): URL {
		const basePath = this.config.padUri;
		const url = new URL(`${basePath}/${editorId}`);

		return url;
	}
}
