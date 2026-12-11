import { ApiProperty } from '@nestjs/swagger';
import { PaginationResponse } from '@shared/controller/dto';
import { BoardImportJobResponse } from './board-import-job.response';

export class BoardImportJobListResponse extends PaginationResponse<BoardImportJobResponse[]> {
	@ApiProperty({ type: [BoardImportJobResponse] })
	data: BoardImportJobResponse[];

	constructor(data: BoardImportJobResponse[], total: number, skip?: number, limit?: number) {
		super(total, skip, limit);
		this.data = data;
	}
}
