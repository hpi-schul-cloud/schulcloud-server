import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsMongoId, IsOptional } from 'class-validator';
import { ConsentType } from '../../domain/types';

export class ConsentDocumentParams {
	@IsEnum(ConsentType)
	@ApiProperty({ enum: ConsentType, enumName: 'ConsentType', description: 'The type of the consent document.' })
	consentType!: ConsentType;

	@IsOptional()
	@IsMongoId()
	@ApiPropertyOptional({
		description: 'The school whose document is preferred. Without it, only the instance-wide document is returned.',
	})
	schoolId?: string;
}
