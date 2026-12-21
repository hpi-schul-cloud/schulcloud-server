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

	// The signal stops the check when the caller does not wait for the result any longer.
	public async checkSource(
		userId: EntityId,
		input: BoardImportInput,
		signal: AbortSignal
	): Promise<BoardImportSourceCheckResult> {
		this.boardImportSourceResolver.checkFeatureEnabled();

		const result =
			'link' in input ? await this.checkLink(userId, input, signal) : await this.checkFile(userId, input, signal);

		return result;
	}

	// A rejected link and a link to a file source do not count against the limit.
	private async checkLink(
		userId: EntityId,
		input: { link: string },
		signal: AbortSignal
	): Promise<BoardImportSourceCheckResult> {
		const fileSourceType = this.boardImportSourceService.findFileSourceOfLink(input.link);
		if (fileSourceType !== undefined) {
			await this.boardImportSourceResolver.checkSourceEnabled(fileSourceType);
			const fileRequired = this.boardImportSourceCheckService.fileRequired(fileSourceType);

			return fileRequired;
		}

		const source = await this.boardImportSourceResolver.resolveEnabledSource(input);
		const result = await this.checkWithinLimit(userId, () => this.boardImportSourceCheckService.check(source, signal));

		return result;
	}

	// A file counts before the parse, so that a user at the limit cannot make the API parse more files.
	private async checkFile(
		userId: EntityId,
		input: { sourceType: string; content: string },
		signal: AbortSignal
	): Promise<BoardImportSourceCheckResult> {
		const result = await this.checkWithinLimit(userId, async () => {
			const source = await this.boardImportSourceResolver.resolveEnabledSource(input);
			const checkResult = await this.boardImportSourceCheckService.check(source, signal);

			return checkResult;
		});

		return result;
	}

	private async checkWithinLimit(
		userId: EntityId,
		check: () => Promise<BoardImportSourceCheckResult>
	): Promise<BoardImportSourceCheckResult> {
		const endCheck = this.boardImportSourceCheckLimitService.startCheck(userId);
		try {
			const result = await check();

			return result;
		} finally {
			endCheck();
		}
	}
}
