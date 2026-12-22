import { ApiProperty } from '@nestjs/swagger';
import { FormerMembershipType } from '../../repo/entity/school-material-transfer-request.entity';

export class TransferFormerMembershipResponse {
	@ApiProperty()
	success: boolean;

	@ApiProperty({ enum: ['course', 'room'], enumName: 'FormerMembershipType' })
	type: FormerMembershipType;

	@ApiProperty()
	refId: string;

	@ApiProperty({ required: false })
	newRefId?: string;

	@ApiProperty({ required: false })
	error?: string;

	@ApiProperty({
		type: [String],
		required: false,
		description: 'Names of the files that could not be copied. The rest of the content was transferred.',
	})
	failedFiles?: string[];

	constructor(props: {
		success: boolean;
		type: FormerMembershipType;
		refId: string;
		newRefId?: string;
		error?: string;
		failedFiles?: string[];
	}) {
		this.success = props.success;
		this.type = props.type;
		this.refId = props.refId;
		this.newRefId = props.newRefId;
		this.error = props.error;
		this.failedFiles = props.failedFiles;
	}
}
