import { Injectable, type OnModuleInit } from '@nestjs/common';
import { Counter, Histogram } from 'prom-client';
import { BoardImportSourceRegistryService } from '../domain/service/board-import-source-registry.service';
import { BoardImportSourceCheckStatus } from '../domain/type';
import { MILLISECONDS_PER_SECOND } from '../board-import.constants';

// A value from a board, a link or a user must never be a label.
@Injectable()
export class BoardImportSourceCheckMetricsService implements OnModuleInit {
	public static readonly checksCounter = new Counter({
		name: 'sc_board_import_source_checks_total',
		help: 'Number of checks of an import source before the start of an import',
		labelNames: ['import_source', 'status'],
	});

	public static readonly checkDurationHistogram = new Histogram({
		name: 'sc_board_import_source_check_duration_seconds',
		help: 'Time of a check of an import source',
		labelNames: ['import_source'],
		buckets: [0.1, 0.25, 0.5, 1, 2.5, 5, 10, 20, 30],
	});

	constructor(private readonly boardImportSourceRegistryService: BoardImportSourceRegistryService) {}

	// A series must start with 0. Otherwise increase() takes the first event as the start value and does not count it.
	public onModuleInit(): void {
		const sources = this.boardImportSourceRegistryService.getAll().map((definition) => definition.type);

		for (const source of sources) {
			BoardImportSourceCheckMetricsService.checkDurationHistogram.zero({ import_source: source });
			for (const status of Object.values(BoardImportSourceCheckStatus)) {
				BoardImportSourceCheckMetricsService.checksCounter.inc({ import_source: source, status }, 0);
			}
		}
	}

	public countCheck(sourceType: string, status: BoardImportSourceCheckStatus, durationInMilliseconds: number): void {
		this.countStatus(sourceType, status);
		BoardImportSourceCheckMetricsService.checkDurationHistogram.observe(
			{ import_source: sourceType },
			durationInMilliseconds / MILLISECONDS_PER_SECOND
		);
	}

	// For an answer without a read of the source, which has no duration.
	public countStatus(sourceType: string, status: BoardImportSourceCheckStatus): void {
		BoardImportSourceCheckMetricsService.checksCounter.inc({ import_source: sourceType, status });
	}
}
