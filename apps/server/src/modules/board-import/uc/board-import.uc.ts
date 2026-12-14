import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { type Page } from '@shared/domain/domainobject';
import { type Pagination } from '@shared/domain/interface';
import { type EntityId } from '@shared/domain/types';
import { type BoardImportInput, type BoardImportJob, BoardImportJobService, type BoardImportTarget } from '../domain';
import { BoardImportSourceResolver } from './board-import-source-resolver';

@Injectable()
export class BoardImportUc {
	constructor(
		private readonly boardImportJobService: BoardImportJobService,
		private readonly boardImportSourceResolver: BoardImportSourceResolver
	) {}

	public async startImport(
		userId: EntityId,
		input: BoardImportInput,
		target: BoardImportTarget
	): Promise<BoardImportJob> {
		this.boardImportSourceResolver.checkFeatureEnabled();

		// Before the source, so that a user at the limit cannot make the API parse an export file.
		await this.boardImportJobService.checkOpenJobLimit(userId);
		const source = await this.boardImportSourceResolver.resolveEnabledSource(input);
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
		const isHidden = await this.boardImportJobService.hideIfFailedOrOverdue(job.id);
		if (!isHidden) {
			throw new ConflictException('Only a failed job or an overdue open job can be hidden.');
		}
	}
}
