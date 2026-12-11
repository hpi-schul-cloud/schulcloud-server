import { RuntimeConfigService } from '@infra/runtime-config';
import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { FeatureDisabledLoggableException } from '@shared/common/loggable-exception';
import { type Page } from '@shared/domain/domainobject';
import { type Pagination } from '@shared/domain/interface';
import { type EntityId } from '@shared/domain/types';
import { BOARD_IMPORT_PUBLIC_API_CONFIG_TOKEN, BoardImportPublicApiConfig } from '../board-import.config';
import {
	type BoardImportInput,
	type BoardImportJob,
	BoardImportJobService,
	type BoardImportSource,
	BoardImportSourceDisabledLoggableException,
	BoardImportSourceService,
	type BoardImportTarget,
} from '../domain';

@Injectable()
export class BoardImportUc {
	constructor(
		private readonly boardImportJobService: BoardImportJobService,
		private readonly boardImportSourceService: BoardImportSourceService,
		private readonly runtimeConfigService: RuntimeConfigService,
		@Inject(BOARD_IMPORT_PUBLIC_API_CONFIG_TOKEN) private readonly config: BoardImportPublicApiConfig
	) {}

	public async startImport(
		userId: EntityId,
		input: BoardImportInput,
		target: BoardImportTarget
	): Promise<BoardImportJob> {
		if (!this.config.featureBoardImportEnabled) {
			throw new FeatureDisabledLoggableException('FEATURE_BOARD_IMPORT_ENABLED');
		}

		// Before the source, so that a user at the limit cannot make the API parse an export file.
		await this.boardImportJobService.checkOpenJobLimit(userId);
		const source = await this.resolveEnabledSource(input);
		const job = await this.boardImportJobService.create(userId, source, target);

		return job;
	}

	public async getJob(userId: EntityId, jobId: EntityId): Promise<BoardImportJob> {
		const job = await this.boardImportJobService.findById(jobId);

		// A job of another user gives the same answer as a missing job, so that job ids cannot be probed.
		if (job?.userId !== userId) {
			throw new NotFoundException();
		}

		return job;
	}

	public async getJobs(
		userId: EntityId,
		target: BoardImportTarget,
		pagination: Pagination
	): Promise<Page<BoardImportJob>> {
		const jobs = await this.boardImportJobService.findByUserAndTarget(userId, target, pagination);

		return jobs;
	}

	public async hideJob(userId: EntityId, jobId: EntityId): Promise<void> {
		const job = await this.getJob(userId, jobId);

		// The tile of a job without an end status is the only place that shows its progress.
		const isHidden = await this.boardImportJobService.hideIfFailedOrTooOld(job);
		if (!isHidden) {
			throw new ConflictException('Only a failed job or an open job above the maximum age can be hidden.');
		}
	}

	private async resolveEnabledSource(input: BoardImportInput): Promise<BoardImportSource> {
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
