import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BoardImportFileNoteReason, BoardImportNoteType } from '../../domain';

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

	@ApiPropertyOptional({ description: 'The kind of an element that the import has no type for.' })
	elementKind?: string;

	@ApiPropertyOptional({
		enum: BoardImportFileNoteReason,
		enumName: 'BoardImportFileNoteReason',
		description: 'The reason why the import did not transfer a file. Only a note for such a file has a reason.',
	})
	reason?: BoardImportFileNoteReason;

	constructor(props: BoardImportNoteResponse) {
		this.type = props.type;
		this.sectionTitle = props.sectionTitle;
		this.cardTitle = props.cardTitle;
		this.elementType = props.elementType;
		this.elementKind = props.elementKind;
		this.reason = props.reason;
	}
}
