import { ObjectId } from '@mikro-orm/mongodb';
import { Inject, Injectable } from '@nestjs/common';
import { type Page } from '@shared/domain/domainobject';
import { type Pagination } from '@shared/domain/interface';
import { type EntityId } from '@shared/domain/types';
import { BoardImportJobProducer } from '../../amqp';
import { BOARD_IMPORT_CONFIG_TOKEN, BoardImportConfig } from '../../board-import.config';
import { BoardImportJob } from '../do';
import { BoardImportJobMetricsService } from '../../metrics';
import { BoardImportJobLimitReachedLoggableException } from '../error';
import { BOARD_IMPORT_JOB_REPO, type BoardImportJobRepo } from '../interface';
import { BoardImportJobStatus, type BoardImportSource, type BoardImportTarget } from '../type';

const MILLISECONDS_PER_MINUTE = 60 * 1000;
const MILLISECONDS_PER_HOUR = 60 * MILLISECONDS_PER_MINUTE;
const MILLISECONDS_PER_DAY = 24 * MILLISECONDS_PER_HOUR;

@Injectable()
export class BoardImportJobService {
	constructor(
		@Inject(BOARD_IMPORT_JOB_REPO) private readonly boardImportJobRepo: BoardImportJobRepo,
		@Inject(BOARD_IMPORT_CONFIG_TOKEN) private readonly config: BoardImportConfig,
		private readonly boardImportJobProducer: BoardImportJobProducer,
		private readonly boardImportJobMetricsService: BoardImportJobMetricsService
	) {}

	// Two requests at the same time can both pass the check, so a user can go above the limit by the number of
	// parallel requests.
	public async checkOpenJobLimit(userId: EntityId): Promise<void> {
		const createdAfter = this.getOpenJobMinCreatedAt();
		const openJobs = await this.boardImportJobRepo.countOpenByUser(userId, createdAfter);
		if (openJobs >= this.config.maxOpenJobsPerUser) {
			throw new BoardImportJobLimitReachedLoggableException(userId);
		}
	}

	public async create(userId: EntityId, source: BoardImportSource, target: BoardImportTarget): Promise<BoardImportJob> {
		const expiresAt = new Date(Date.now() + this.config.jobRetentionInDays * MILLISECONDS_PER_DAY);
		const job = new BoardImportJob({
			id: new ObjectId().toHexString(),
			status: BoardImportJobStatus.WAITING,
			userId,
			source,
			target,
			expiresAt,
			attempts: 0,
			createdAt: new Date(),
			checkpoints: [],
		});

		const savedJob = await this.boardImportJobRepo.save(job);
		this.boardImportJobMetricsService.countCreatedJob(savedJob);

		try {
			await this.boardImportJobProducer.publishJob({ jobId: savedJob.id }, savedJob.expiresAt);
		} catch (error) {
			// The broker can still enqueue a message after a publish error. The job fails only if no worker took it.
			const isFailed = await this.boardImportJobRepo.failIfWaiting(savedJob.id);
			if (isFailed) {
				this.boardImportJobMetricsService.countNotPublishedJob(savedJob);
			}
			const startedJob = isFailed ? null : await this.boardImportJobRepo.findById(savedJob.id);

			if (!startedJob) {
				throw error;
			}

			return startedJob;
		}

		return savedJob;
	}

	public async findById(id: EntityId): Promise<BoardImportJob | null> {
		const job = await this.boardImportJobRepo.findById(id);

		return job;
	}

	public async findByUserAndTarget(
		userId: EntityId,
		target: BoardImportTarget,
		pagination: Pagination
	): Promise<Page<BoardImportJob>> {
		const jobs = await this.boardImportJobRepo.findByUserAndTarget(userId, target, pagination);

		return jobs;
	}

	// An overdue open job fails first, because it will not get an end status. A started job is overdue only after its
	// maximum duration, so that the user cannot stop an import that a worker still runs.
	// Returns false when the job is neither failed nor overdue.
	public async hideIfFailedOrOverdue(jobId: EntityId): Promise<boolean> {
		const startedBefore = new Date(Date.now() - this.config.jobMaxDurationInMinutes * MILLISECONDS_PER_MINUTE);
		await this.boardImportJobRepo.failIfOverdue(jobId, this.getOpenJobMinCreatedAt(), startedBefore);
		const isHidden = await this.boardImportJobRepo.hideIfFailed(jobId);

		return isHidden;
	}

	private getOpenJobMinCreatedAt(): Date {
		const minCreatedAt = new Date(Date.now() - this.config.openJobMaxAgeInHours * MILLISECONDS_PER_HOUR);

		return minCreatedAt;
	}
}
