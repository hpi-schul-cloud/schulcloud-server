import { ApiProperty } from '@nestjs/swagger';

export class BoardImportProgressResponse {
	@ApiProperty({ description: 'The number of cards of the board that the import creates.' })
	total: number;

	@ApiProperty({ description: 'The number of cards that the import has created with all their elements and files.' })
	imported: number;

	constructor(props: BoardImportProgressResponse) {
		this.total = props.total;
		this.imported = props.imported;
	}
}
