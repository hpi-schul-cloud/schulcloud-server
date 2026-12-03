import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';

export class UpdateVisibilityBodyParams {
	@ApiProperty({ description: 'Whether users of other schools can find the current user.' })
	@IsBoolean()
	discoverable!: boolean;
}
