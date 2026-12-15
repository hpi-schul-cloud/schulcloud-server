import { Logger } from '@infra/logger';
import { ObjectId } from '@mikro-orm/mongodb';
import { Inject, Injectable } from '@nestjs/common';
import { type Page } from '@shared/domain/domainobject';
import { type Pagination } from '@shared/domain/interface';
import { type EntityId } from '@shared/domain/types';
import { BoardImportJobProducer } from '../../amqp';
import { BOARD_IMPORT_CONFIG_TOKEN, BoardImportConfig } from '../../board-import.config';
import { BoardImportJob } from '../do';
import { BoardImportJobMetricsService } from '../../metrics';
import { BoardImportJobLimitReachedLoggableException, BoardImportJobUnreadableError } from '../error';
import { getBoardImportErrorData } from './board-import-error-data';
import { BOARD_IMPORT_JOB_REPO, type BoardImportJobRepo } from '../interface';
import { BoardImportJobLogReason, BoardImportJobStatus, type BoardImportSource, type BoardImportTarget } from '../type';

const MILLISECONDS_PER_MINUTE = 60 * 1000;
const MILLISECONDS_PER_HOUR = 60 * MILLISECONDS_PER_MINUTE;
const MILLISECONDS_PER_DAY = 24 * MILLISECONDS_PER_HOUR;

@Injectable()
export class BoardImportJobService {
	constructor(
		@Inject(BOARD_IMPORT_JOB_REPO) private readonly boardImportJobRepo: BoardImportJobRepo,
		@Inject(BOARD_IMPORT_CONFIG_TOKEN) private readonly config: BoardImportConfig,
		private readonly boardImportJobProducer: BoardImportJobProducer,
		private readonly boardImportJobMetricsService: BoardImportJobMetricsService,
		private readonly logger: Logger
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
			const startedJob = await this.failIfNotStarted(savedJob);

			if (!startedJob) {
				throw error;
			}

			return startedJob;
		}

		return savedJob;
	}

	// Returns null when the stored job does not match the domain object, like for a job that does not exist.
	public async findById(id: EntityId): Promise<BoardImportJob | null> {
		try {
			const job = await this.boardImportJobRepo.findById(id);

			return job;
		} catch (error) {
			if (!(error instanceof BoardImportJobUnreadableError)) {
				throw error;
			}
			this.logger.warning('Board import job skipped', { jobId: id, reason: BoardImportJobLogReason.JOB_UNREADABLE });

			return null;
		}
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
	public async hideIfFailedOrOverdue(job: BoardImportJob): Promise<boolean> {
		const startedBefore = new Date(Date.now() - this.config.jobMaxDurationInMinutes * MILLISECONDS_PER_MINUTE);
		const isFailed = await this.boardImportJobRepo.failIfOverdue(job.id, this.getOpenJobMinCreatedAt(), startedBefore);
		if (isFailed) {
			const reason = BoardImportJobLogReason.MAX_DURATION;
			this.boardImportJobMetricsService.countFailedJob(reason, job);
			this.logger.warning('Board import job failed', {
				jobId: job.id,
				userId: job.userId,
				reason,
				attempts: job.attempts,
			});
		}
		const isHidden = await this.boardImportJobRepo.hideIfFailed(job.id);

		return isHidden;
	}

	// The broker can still enqueue a message after a publish error. The job fails only if no worker took it.
	// Returns the job that a worker took, or null. Does not reject, so that the caller can pass the publish error.
	private async failIfNotStarted(job: BoardImportJob): Promise<BoardImportJob | null> {
		try {
			const isFailed = await this.boardImportJobRepo.failIfWaiting(job.id);
			if (isFailed) {
				this.boardImportJobMetricsService.countNotPublishedJob(job);

				return null;
			}
			const startedJob = await this.boardImportJobRepo.findById(job.id);

			return startedJob;
		} catch (error) {
			const errorData = getBoardImportErrorData(error);
			this.logger.warning('Board import job not failed after a publish error', { jobId: job.id, ...errorData });

			return null;
		}
	}

	private getOpenJobMinCreatedAt(): Date {
		const minCreatedAt = new Date(Date.now() - this.config.openJobMaxAgeInHours * MILLISECONDS_PER_HOUR);

		return minCreatedAt;
	}
}
