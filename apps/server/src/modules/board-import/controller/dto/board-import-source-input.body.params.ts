import { ApiPropertyOptional } from '@nestjs/swagger';
import { PrivacyProtect } from '@shared/controller/validator';
import { IsNotEmpty, IsString, IsUrl, ValidateIf } from 'class-validator';

export class BoardImportSourceInputBodyParams {
	@ValidateIf((params: BoardImportSourceInputBodyParams) => params.link !== undefined || params.content === undefined)
	@IsUrl({ protocols: ['https'], require_protocol: true, disallow_auth: true })
	@PrivacyProtect()
	@ApiPropertyOptional({
		description: 'The share link of the board. Only https links are valid. Give the link, or sourceType and content.',
	})
	link?: string;

	@ValidateIf((params: BoardImportSourceInputBodyParams) => params.content !== undefined)
	@IsString()
	@IsNotEmpty()
	@ApiPropertyOptional({ description: 'The source of the export file. Necessary together with content.' })
	sourceType?: string;

	@ValidateIf((params: BoardImportSourceInputBodyParams) => params.content !== undefined)
	@IsString()
	@IsNotEmpty()
	@PrivacyProtect()
	@ApiPropertyOptional({ description: 'The content of the export file of the board, as text.' })
	content?: string;
}
