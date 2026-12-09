import { Logger } from '@infra/logger';
import { MikroORM, RequestContext } from '@mikro-orm/core';
import { Inject, Injectable } from '@nestjs/common';
import { Gauge } from 'prom-client';
import { BOARD_IMPORT_CONFIG_TOKEN, BoardImportConfig } from '../board-import.config';
import { BOARD_IMPORT_JOB_REPO, type BoardImportJobRepo } from '../domain/interface';
import { BoardImportSourceRegistryService } from '../domain/service/board-import-source-registry.service';
import { type BoardImportJobCount, BoardImportJobStatus } from '../domain/type';

const MILLISECONDS_PER_MINUTE = 60 * 1000;

const OPEN_STATUSES = [BoardImportJobStatus.WAITING, BoardImportJobStatus.RUNNING];

// Must stay below the scrape timeout of Prometheus, because a scrape waits for all collects.
export const BOARD_IMPORT_COUNT_TIMEOUT_IN_MS = 3000;

// The values come from the database at each scrape. The worker cannot report them: it does not run while no job
// waits, and a job whose worker stopped keeps the status running.
@Injectable()
export class BoardImportOpenJobsMetricsService {
	private readonly openJobsGauge: Gauge<'import_source' | 'status'>;

	private readonly overdueJobsGauge: Gauge<'import_source'>;

	constructor(
		@Inject(BOARD_IMPORT_JOB_REPO) private readonly boardImportJobRepo: BoardImportJobRepo,
		@Inject(BOARD_IMPORT_CONFIG_TOKEN) private readonly config: BoardImportConfig,
		private readonly boardImportSourceRegistryService: BoardImportSourceRegistryService,
		private readonly orm: MikroORM,
		private readonly logger: Logger
	) {
		this.openJobsGauge = new Gauge({
			name: 'sc_board_import_open_jobs',
			help: 'Number of import jobs without an end status',
			labelNames: ['import_source', 'status'],
			collect: (): Promise<void> => this.collectOpenJobs(),
		});

		this.overdueJobsGauge = new Gauge({
			name: 'sc_board_import_overdue_jobs',
			help: 'Number of running import jobs that started before the maximum duration of a job',
			labelNames: ['import_source'],
			collect: (): Promise<void> => this.collectOverdueJobs(),
		});
	}

	private async collectOpenJobs(): Promise<void> {
		this.openJobsGauge.reset();
		const counts = await this.countJobs(OPEN_STATUSES);

		for (const { sourceType, status, count } of counts) {
			this.openJobsGauge.set({ import_source: sourceType, status }, count);
		}
	}

	private async collectOverdueJobs(): Promise<void> {
		this.overdueJobsGauge.reset();
		const maxDurationInMs = this.config.jobMaxDurationInMinutes * MILLISECONDS_PER_MINUTE;
		const startedBefore = new Date(Date.now() - maxDurationInMs);
		const counts = await this.countJobs([BoardImportJobStatus.RUNNING], startedBefore);

		for (const { sourceType, count } of counts) {
			this.overdueJobsGauge.set({ import_source: sourceType }, count);
		}
	}

	// Each known source has an entry for each status, with the count 0 without jobs, so that its series does not end.
	// After a database error or a timeout the list is empty. The error is not thrown, because then the scrape gives no metrics at all.
	private async countJobs(statuses: BoardImportJobStatus[], startedBefore?: Date): Promise<BoardImportJobCount[]> {
		let storedCounts: BoardImportJobCount[];
		let timeout: NodeJS.Timeout | undefined;
		try {
			const count = RequestContext.create(this.orm.em, () =>
				this.boardImportJobRepo.countJobs(statuses, BOARD_IMPORT_COUNT_TIMEOUT_IN_MS, startedBefore)
			);
			// The time limit of the query does not include the wait for a database connection.
			const timeLimit = new Promise<never>((_resolve, reject) => {
				timeout = setTimeout(() => reject(new Error('Count timed out')), BOARD_IMPORT_COUNT_TIMEOUT_IN_MS);
			});
			storedCounts = await Promise.race([count, timeLimit]);
		} catch {
			this.logger.warning('Board import jobs not counted');

			return [];
		} finally {
			clearTimeout(timeout);
		}

		const sourceTypes = this.boardImportSourceRegistryService.getAll().map((definition) => definition.type);
		const emptyCounts = sourceTypes.flatMap((sourceType) =>
			statuses.map((status) => {
				return { sourceType, status, count: 0 };
			})
		);
		const counts = [...emptyCounts, ...storedCounts];

		return counts;
	}
}
