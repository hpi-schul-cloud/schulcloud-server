import { ApiProperty } from '@nestjs/swagger';

export class BoardImportProgressResponse {
	@ApiProperty({ description: 'The number of sections, cards and files that the import processes.' })
	total: number;

	@ApiProperty({ description: 'The number of sections, cards and files that the import has processed.' })
	imported: number;

	constructor(props: BoardImportProgressResponse) {
		this.total = props.total;
		this.imported = props.imported;
	}
}
