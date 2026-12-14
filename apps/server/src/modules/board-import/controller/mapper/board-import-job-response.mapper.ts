import { type Page } from '@shared/domain/domainobject';
import { type Pagination } from '@shared/domain/interface';
import { type BoardImportJob } from '../../domain';
import {
	BoardImportJobListResponse,
	BoardImportJobResponse,
	BoardImportNoteResponse,
	BoardImportProgressResponse,
} from '../dto';

export class BoardImportJobResponseMapper {
	public static mapToResponse(job: BoardImportJob): BoardImportJobResponse {
		const progress = job.getProgress();
		const response = new BoardImportJobResponse({
			id: job.id,
			status: job.status,
			sourceType: job.source.type,
			createdAt: job.createdAt,
			endedAt: job.endedAt,
			expiresAt: job.expiresAt,
			sourceLink: job.source.link,
			title: job.plan?.title,
			boardId: job.boardId,
			failureReason: job.failureReason,
			notes: job.getAllNotes().map((note) => new BoardImportNoteResponse(note)),
			progress: progress && new BoardImportProgressResponse(progress),
		});

		return response;
	}

	public static mapToListResponse(jobs: Page<BoardImportJob>, pagination: Pagination): BoardImportJobListResponse {
		const data = jobs.data.map((job) => BoardImportJobResponseMapper.mapToResponse(job));
		const response = new BoardImportJobListResponse(data, jobs.total, pagination.skip, pagination.limit);

		return response;
	}
}
