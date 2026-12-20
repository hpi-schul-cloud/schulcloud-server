import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsMongoId, IsOptional, IsString, MaxLength } from 'class-validator';

export class ConsentDocumentFileUrlParams {
	@IsMongoId()
	@ApiProperty({ description: 'The id of the consent version.' })
	consentVersionId!: string;
}

export class ConsentDocumentFileParams {
	@IsOptional()
	@IsString()
	@MaxLength(100)
	@ApiPropertyOptional({
		description: 'The file name shown by the browser, translated by the client. Defaults to the title of the version.',
	})
	fileName?: string;
}
