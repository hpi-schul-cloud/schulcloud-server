import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BoardImportSourceCheckStatus } from '../../domain';

export class BoardImportSourceCheckBoardResponse {
	@ApiProperty({ description: 'The title of the board.' })
	title!: string;

	@ApiProperty({ description: 'The number of sections of the board.' })
	sectionCount!: number;

	@ApiProperty({ description: 'The number of cards of the board.' })
	cardCount!: number;
}

export class BoardImportSourceCheckResponse {
	@ApiProperty({ description: 'The type of the source of the link or of the file.' })
	sourceType!: string;

	@ApiProperty({
		description:
			'The result of the check. NOT_CHECKED means that the check did not finish, so the import can still work.',
		enum: BoardImportSourceCheckStatus,
		enumName: 'BoardImportSourceCheckStatus',
	})
	status!: BoardImportSourceCheckStatus;

	@ApiPropertyOptional({
		type: BoardImportSourceCheckBoardResponse,
		description: 'The summary of the board. Set only when the status is READABLE.',
	})
	board?: BoardImportSourceCheckBoardResponse;
}
