import { ApiProperty } from '@nestjs/swagger';
import { Transform, type TransformFnParams } from 'class-transformer';
import { IsBoolean } from 'class-validator';

export class UpdateVisibilityBodyParams {
	@ApiProperty({ description: 'Whether users of other schools can find the current user.' })
	// Validate the raw value: the global implicit conversion would turn the string "false" into true
	@Transform(({ obj, key }: TransformFnParams) => (obj as Record<string, unknown>)[key])
	@IsBoolean()
	discoverable!: boolean;
}
