import { ApiProperty, ApiPropertyOptional, getSchemaPath } from '@nestjs/swagger';
import { InputFormat } from '@shared/domain/types';
import { Type } from 'class-transformer';
import { IsEnum, IsMongoId, IsOptional, IsString, MaxLength, ValidateIf, ValidateNested } from 'class-validator';
import { ContentElementType } from '../../../domain/types';

abstract class ElementContentBody {
	@IsEnum(ContentElementType)
	@ApiProperty({
		enum: ContentElementType,
		description: 'the type of the updated element',
		enumName: 'ContentElementType',
	})
	type!: ContentElementType;
}

export class FileContentBody {
	@IsString()
	@ApiProperty({})
	caption!: string;

	@IsString()
	@ApiProperty({})
	alternativeText!: string;
}

export class FileElementContentBody extends ElementContentBody {
	@ApiProperty({ type: () => ContentElementType.FILE })
	type!: ContentElementType.FILE;

	@ValidateNested()
	@ApiProperty()
	content!: FileContentBody;
}

export class LinkContentBody {
	@IsString()
	@ApiProperty({})
	url!: string;

	@IsString()
	@IsOptional()
	@ApiProperty({})
	title?: string;

	@IsString()
	@IsOptional()
	@ApiProperty({})
	description?: string;

	@IsString()
	@IsOptional()
	@ApiProperty({})
	imageUrl?: string;

	@IsString()
	@IsOptional()
	@ApiProperty({})
	originalImageUrl?: string;
}

export class LinkElementContentBody extends ElementContentBody {
	@ApiProperty({ type: () => ContentElementType.LINK })
	type!: ContentElementType.LINK;

	@ValidateNested()
	@ApiProperty({})
	content!: LinkContentBody;
}

export class DrawingContentBody {
	@IsString()
	@ApiProperty()
	description!: string;
}

export class DrawingElementContentBody extends ElementContentBody {
	@ApiProperty({ type: () => ContentElementType.DRAWING })
	type!: ContentElementType.DRAWING;

	@ValidateNested()
	@ApiProperty()
	content!: DrawingContentBody;
}

export class RichTextContentBody {
	@IsString()
	@ApiProperty()
	text!: string;

	@IsEnum(InputFormat)
	@ApiProperty()
	inputFormat!: InputFormat;
}

export class RichTextElementContentBody extends ElementContentBody {
	@ApiProperty({ type: () => ContentElementType.RICH_TEXT })
	type!: ContentElementType.RICH_TEXT;

	@ValidateNested()
	@ApiProperty()
	content!: RichTextContentBody;
}

export class ExternalToolContentBody {
	@IsMongoId()
	@IsOptional()
	@ApiPropertyOptional()
	contextExternalToolId?: string;
}

export class ExternalToolElementContentBody extends ElementContentBody {
	@ApiProperty({ type: () => ContentElementType.EXTERNAL_TOOL })
	type!: ContentElementType.EXTERNAL_TOOL;

	@ValidateNested()
	@ApiProperty()
	content!: ExternalToolContentBody;
}

export class VideoConferenceContentBody {
	@IsString()
	@ApiProperty()
	title!: string;
}

export class VideoConferenceElementContentBody extends ElementContentBody {
	@ApiProperty({ type: () => ContentElementType.VIDEO_CONFERENCE })
	type!: ContentElementType.VIDEO_CONFERENCE;

	@ValidateNested()
	@ApiProperty()
	content!: VideoConferenceContentBody;
}

export class FileFolderContentBody {
	@IsString()
	@ApiProperty()
	title!: string;
}

export class FileFolderElementContentBody extends ElementContentBody {
	@ApiProperty({ type: () => ContentElementType.FILE_FOLDER })
	type!: ContentElementType.FILE_FOLDER;

	@ValidateNested()
	@ApiProperty()
	content!: FileFolderContentBody;
}

export class H5pContentBody {
	@IsMongoId()
	@IsOptional()
	@ApiPropertyOptional()
	contentId?: string;
}

export class H5pElementContentBody extends ElementContentBody {
	@ApiProperty({ type: () => ContentElementType.H5P })
	type!: ContentElementType.H5P;

	@ValidateNested()
	@ApiProperty()
	content!: H5pContentBody;
}

// The request body may have 100 kB at most. Most characters take up to 3 bytes in JSON, so a typical HTML fits.
// Characters outside the BMP (4 bytes) and escaped control characters (6 bytes) can exceed it and get 413.
export const COLLABORATIVE_TEXT_EDITOR_HTML_MAX_LENGTH = 30000;

export class CollaborativeTextEditorContentBody {
	@IsString()
	@MaxLength(COLLABORATIVE_TEXT_EDITOR_HTML_MAX_LENGTH)
	// Unlike @IsOptional(), this rejects null. A null would reach Etherpad as the text "null".
	@ValidateIf((body: CollaborativeTextEditorContentBody) => body.html !== undefined)
	@ApiPropertyOptional({
		description:
			'The first content of the editor, as HTML. The editor keeps only the formats that it knows. An editor that has a pad already is rejected.',
		maxLength: COLLABORATIVE_TEXT_EDITOR_HTML_MAX_LENGTH,
	})
	html?: string;
}

export class CollaborativeTextEditorElementContentBody extends ElementContentBody {
	@ApiProperty({ type: () => ContentElementType.COLLABORATIVE_TEXT_EDITOR })
	type!: ContentElementType.COLLABORATIVE_TEXT_EDITOR;

	@ValidateNested()
	@ApiProperty()
	content!: CollaborativeTextEditorContentBody;
}

export type AnyElementContentBody =
	| FileContentBody
	| DrawingContentBody
	| LinkContentBody
	| RichTextContentBody
	| ExternalToolContentBody
	| VideoConferenceContentBody
	| FileFolderContentBody
	| H5pContentBody
	| CollaborativeTextEditorContentBody;

export class UpdateElementContentBodyParams {
	@ValidateNested()
	@Type(() => ElementContentBody, {
		discriminator: {
			property: 'type',
			subTypes: [
				{ value: FileElementContentBody, name: ContentElementType.FILE },
				{ value: LinkElementContentBody, name: ContentElementType.LINK },
				{ value: RichTextElementContentBody, name: ContentElementType.RICH_TEXT },
				{ value: ExternalToolElementContentBody, name: ContentElementType.EXTERNAL_TOOL },
				{ value: DrawingElementContentBody, name: ContentElementType.DRAWING },
				{ value: VideoConferenceElementContentBody, name: ContentElementType.VIDEO_CONFERENCE },
				{ value: FileFolderElementContentBody, name: ContentElementType.FILE_FOLDER },
				{ value: H5pElementContentBody, name: ContentElementType.H5P },
				{ value: CollaborativeTextEditorElementContentBody, name: ContentElementType.COLLABORATIVE_TEXT_EDITOR },
			],
		},
		keepDiscriminatorProperty: true,
	})
	@ApiProperty({
		oneOf: [
			{ $ref: getSchemaPath(FileElementContentBody) },
			{ $ref: getSchemaPath(LinkElementContentBody) },
			{ $ref: getSchemaPath(RichTextElementContentBody) },
			{ $ref: getSchemaPath(ExternalToolElementContentBody) },
			{ $ref: getSchemaPath(DrawingElementContentBody) },
			{ $ref: getSchemaPath(VideoConferenceElementContentBody) },
			{ $ref: getSchemaPath(FileFolderElementContentBody) },
			{ $ref: getSchemaPath(H5pElementContentBody) },
			{ $ref: getSchemaPath(CollaborativeTextEditorElementContentBody) },
		],
	})
	data!:
		| FileElementContentBody
		| LinkElementContentBody
		| RichTextElementContentBody
		| ExternalToolElementContentBody
		| DrawingElementContentBody
		| VideoConferenceElementContentBody
		| FileFolderElementContentBody
		| H5pElementContentBody
		| CollaborativeTextEditorElementContentBody;
}
