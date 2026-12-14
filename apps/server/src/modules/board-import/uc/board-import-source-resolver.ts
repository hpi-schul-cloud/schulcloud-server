import { RuntimeConfigService } from '@infra/runtime-config';
import { Inject, Injectable } from '@nestjs/common';
import { FeatureDisabledLoggableException } from '@shared/common/loggable-exception';
import { BOARD_IMPORT_PUBLIC_API_CONFIG_TOKEN, BoardImportPublicApiConfig } from '../board-import.config';
import {
	type BoardImportInput,
	type BoardImportSource,
	BoardImportSourceDisabledLoggableException,
	BoardImportSourceService,
} from '../domain';

@Injectable()
export class BoardImportSourceResolver {
	constructor(
		private readonly boardImportSourceService: BoardImportSourceService,
		private readonly runtimeConfigService: RuntimeConfigService,
		@Inject(BOARD_IMPORT_PUBLIC_API_CONFIG_TOKEN) private readonly config: BoardImportPublicApiConfig
	) {}

	public checkFeatureEnabled(): void {
		if (!this.config.featureBoardImportEnabled) {
			throw new FeatureDisabledLoggableException('FEATURE_BOARD_IMPORT_ENABLED');
		}
	}

	public async resolveEnabledSource(input: BoardImportInput): Promise<BoardImportSource> {
		if ('link' in input) {
			const source = this.boardImportSourceService.resolveSource(input.link);
			await this.checkSourceEnabled(source.type);

			return source;
		}

		// The switch comes first, so a switched-off source gets the same answer for each file and parses none.
		await this.checkSourceEnabled(input.sourceType);
		const source = this.boardImportSourceService.resolveFileSource(input.sourceType, input.content);

		return source;
	}

	private async checkSourceEnabled(sourceType: string): Promise<void> {
		const switchKey = this.boardImportSourceService.getSwitchKey(sourceType);
		const isSourceEnabled = await this.runtimeConfigService.getBoolean(switchKey);
		if (!isSourceEnabled) {
			throw new BoardImportSourceDisabledLoggableException(sourceType);
		}
	}
}
