import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PrivacyProtect } from '@shared/controller/validator';
import { IsEnum, IsMongoId, IsNotEmpty, IsString, IsUrl, ValidateIf } from 'class-validator';
import { BoardImportTargetType } from '../../domain';

export class CreateBoardImportJobBodyParams {
	@ValidateIf((params: CreateBoardImportJobBodyParams) => params.link !== undefined || params.content === undefined)
	@IsUrl({ protocols: ['https'], require_protocol: true, disallow_auth: true })
	@PrivacyProtect()
	@ApiPropertyOptional({
		description:
			'The share link of the board to import. Only https links are valid. Give the link, or sourceType and content.',
	})
	link?: string;

	@ValidateIf((params: CreateBoardImportJobBodyParams) => params.content !== undefined)
	@IsString()
	@IsNotEmpty()
	@ApiPropertyOptional({ description: 'The source of the export file. Necessary together with content.' })
	sourceType?: string;

	@ValidateIf((params: CreateBoardImportJobBodyParams) => params.content !== undefined)
	@IsString()
	@IsNotEmpty()
	@PrivacyProtect()
	@ApiPropertyOptional({ description: 'The content of the export file of the board to import, as text.' })
	content?: string;

	@IsEnum(BoardImportTargetType)
	@ApiProperty({
		description: 'The type of the target that gets the imported board.',
		enum: BoardImportTargetType,
		enumName: 'BoardImportTargetType',
	})
	targetType!: BoardImportTargetType;

	@IsMongoId()
	@ApiProperty({ description: 'The id of the room or course that gets the imported board.' })
	targetId!: string;
}
