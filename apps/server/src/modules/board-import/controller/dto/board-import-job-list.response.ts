import { ApiProperty } from '@nestjs/swagger';
import { BoardImportJobResponse } from './board-import-job.response';

export class BoardImportJobListResponse {
	@ApiProperty({ type: [BoardImportJobResponse] })
	data: BoardImportJobResponse[];

	constructor(data: BoardImportJobResponse[]) {
		this.data = data;
	}
}
