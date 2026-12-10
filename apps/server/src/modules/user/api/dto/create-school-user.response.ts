import { ApiProperty } from '@nestjs/swagger';

export enum SchoolUserInvitationOutcome {
	NOT_REQUESTED = 'not-requested',
	SENT = 'sent',
	FAILED = 'failed',
}

export class CreateSchoolUserResponse {
	@ApiProperty()
	id: string;

	@ApiProperty({ enum: SchoolUserInvitationOutcome, enumName: 'SchoolUserInvitationOutcome' })
	invitation: SchoolUserInvitationOutcome;

	constructor(id: string, invitation: SchoolUserInvitationOutcome) {
		this.id = id;
		this.invitation = invitation;
	}
}
