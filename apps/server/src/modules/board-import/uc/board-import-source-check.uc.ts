import { Injectable } from '@nestjs/common';
import { type EntityId } from '@shared/domain/types';
import {
	type BoardImportInput,
	BoardImportSourceCheckLimitService,
	type BoardImportSourceCheckResult,
	BoardImportSourceCheckService,
	BoardImportSourceCheckStatus,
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

		if ('link' in input) {
			const fileSourceType = this.boardImportSourceService.findFileSourceOfLink(input.link);
			if (fileSourceType !== undefined) {
				const fileRequired: BoardImportSourceCheckResult = {
					sourceType: fileSourceType,
					status: BoardImportSourceCheckStatus.FILE_REQUIRED,
				};

				return fileRequired;
			}
		}

		const source = await this.boardImportSourceResolver.resolveEnabledSource(input);
		// A rejected input and a link to a file source do not count. Each check that reads a board or a file counts.
		this.boardImportSourceCheckLimitService.checkLimit(userId);
		const result = await this.boardImportSourceCheckService.check(source);

		return result;
	}
}
