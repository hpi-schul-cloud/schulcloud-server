import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BoardImportJobLogReason, BoardImportJobStatus } from '../../domain';
import { BoardImportNoteResponse } from './board-import-note.response';
import { BoardImportProgressResponse } from './board-import-progress.response';

export class BoardImportJobResponse {
	@ApiProperty({ description: 'The id of the import job.' })
	id: string;

	@ApiProperty({ enum: BoardImportJobStatus, enumName: 'BoardImportJobStatus' })
	status: BoardImportJobStatus;

	@ApiProperty({ description: 'The source of the board, for example taskcards.' })
	sourceType: string;

	@ApiProperty({ description: 'The time when the user started the import.' })
	createdAt: Date;

	@ApiPropertyOptional({
		description: 'The time when the job got its end status. Only a job with an end status has it.',
	})
	endedAt?: Date;

	@ApiProperty({ description: 'The time until which the job exists. After this time, the server deletes the job.' })
	expiresAt: Date;

	@ApiPropertyOptional({
		description: 'The share link of the board in the source. Only a job of a source with a link has it.',
	})
	sourceLink?: string;

	@ApiPropertyOptional({
		description: 'The title of the board. A job has no title before the import has read the source.',
	})
	title?: string;

	@ApiPropertyOptional({
		description: 'The id of the board that the import fills. A job has no board before the import has created it.',
	})
	boardId?: string;

	@ApiPropertyOptional({
		enum: BoardImportJobLogReason,
		enumName: 'BoardImportJobFailureReason',
		description: 'The reason why the job failed. Only a failed job has a reason.',
	})
	failureReason?: BoardImportJobLogReason;

	@ApiProperty({
		type: [BoardImportNoteResponse],
		description:
			'The content of the source that the board does not contain as the source has it. Set when the import has planned the board. Complete only for a finished job.',
	})
	notes: BoardImportNoteResponse[];

	@ApiPropertyOptional({
		type: BoardImportProgressResponse,
		description: 'The progress of the import. A job has no progress before the import has read the source.',
	})
	progress?: BoardImportProgressResponse;

	constructor(props: BoardImportJobResponse) {
		this.id = props.id;
		this.status = props.status;
		this.sourceType = props.sourceType;
		this.createdAt = props.createdAt;
		this.endedAt = props.endedAt;
		this.expiresAt = props.expiresAt;
		this.sourceLink = props.sourceLink;
		this.title = props.title;
		this.boardId = props.boardId;
		this.failureReason = props.failureReason;
		this.notes = props.notes;
		this.progress = props.progress;
	}
}
