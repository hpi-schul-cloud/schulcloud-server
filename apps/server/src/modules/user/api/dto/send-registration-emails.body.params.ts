import { ApiProperty } from '@nestjs/swagger';
import { IsArray, IsMongoId } from 'class-validator';

export class SendRegistrationEmailsBodyParams {
	@ApiProperty({ type: [String] })
	@IsArray()
	@IsMongoId({ each: true })
	userIds!: string[];
}
