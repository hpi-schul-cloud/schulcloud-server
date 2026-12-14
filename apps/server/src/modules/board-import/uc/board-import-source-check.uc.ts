import { Injectable } from '@nestjs/common';
import { type EntityId } from '@shared/domain/types';
import {
	type BoardImportInput,
	BoardImportSourceCheckLimitService,
	type BoardImportSourceCheckResult,
	BoardImportSourceCheckService,
	BoardImportSourceService,
} from '../domain';
import { BoardImportSourceResolver } from './board-import-source-resolver';

@Injectable()
export class BoardImportSourceCheckUc {
	constructor(
		private readonly boardImportSourceResolver: BoardImportSourceResolver,
		private readonly boardImportSourceService: BoardImportSourceService,
		private readonly boardImportSourceCheckService: BoardImportSourceCheckService,
		private readonly boardImportSourceCheckLimitService: BoardImportSourceCheckLimitService
	) {}

	public async checkSource(userId: EntityId, input: BoardImportInput): Promise<BoardImportSourceCheckResult> {
		this.boardImportSourceResolver.checkFeatureEnabled();

		const result = 'link' in input ? await this.checkLink(userId, input) : await this.checkFile(userId, input);

		return result;
	}

	// A rejected link and a link to a file source do not count against the limit.
	private async checkLink(userId: EntityId, input: { link: string }): Promise<BoardImportSourceCheckResult> {
		const fileSourceType = this.boardImportSourceService.findFileSourceOfLink(input.link);
		if (fileSourceType !== undefined) {
			await this.boardImportSourceResolver.checkSourceEnabled(fileSourceType);
			const fileRequired = this.boardImportSourceCheckService.fileRequired(fileSourceType);

			return fileRequired;
		}

		const source = await this.boardImportSourceResolver.resolveEnabledSource(input);
		this.boardImportSourceCheckLimitService.checkLimit(userId);
		const result = await this.boardImportSourceCheckService.check(source);

		return result;
	}

	// A file counts before the parse, so that a user at the limit cannot make the API parse more files.
	private async checkFile(
		userId: EntityId,
		input: { sourceType: string; content: string }
	): Promise<BoardImportSourceCheckResult> {
		this.boardImportSourceCheckLimitService.checkLimit(userId);
		const source = await this.boardImportSourceResolver.resolveEnabledSource(input);
		const result = await this.boardImportSourceCheckService.check(source);

		return result;
	}
}
