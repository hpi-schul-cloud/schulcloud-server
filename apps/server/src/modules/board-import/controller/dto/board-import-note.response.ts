import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BoardImportNoteType } from '../../domain';

export class BoardImportNoteResponse {
	@ApiProperty({ enum: BoardImportNoteType, enumName: 'BoardImportNoteType' })
	type: BoardImportNoteType;

	@ApiPropertyOptional({ description: 'The title of the section in the source.' })
	sectionTitle?: string;

	@ApiPropertyOptional({ description: 'The title of the card in the source.' })
	cardTitle?: string;

	@ApiPropertyOptional({
		description:
			'The name of the element type in the intermediate model or in the board plan, for example not-supported or video-conference.',
	})
	elementType?: string;

	@ApiPropertyOptional({
		description:
			'The kind of an element that the import has no type for, or of a file with content that the board cannot run, for example h5p.',
	})
	elementKind?: string;

	constructor(props: BoardImportNoteResponse) {
		this.type = props.type;
		this.sectionTitle = props.sectionTitle;
		this.cardTitle = props.cardTitle;
		this.elementType = props.elementType;
		this.elementKind = props.elementKind;
	}
}
