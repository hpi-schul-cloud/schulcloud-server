import { HttpStatus } from '@nestjs/common';
import { BusinessError } from '@shared/common/error';
import { type Loggable, type LoggableMessage } from '@shared/common/loggable';
import { type EntityId } from '@shared/domain/types';

export class BoardImportJobLimitReachedLoggableException extends BusinessError implements Loggable {
	constructor(private readonly userId: EntityId) {
		super(
			{
				type: 'BOARD_IMPORT_JOB_LIMIT_REACHED',
				title: 'Board Import Job Limit Reached',
				defaultMessage: 'Too many imports of this user run at the moment.',
			},
			HttpStatus.TOO_MANY_REQUESTS
		);
	}

	public getLogMessage(): LoggableMessage {
		const message: LoggableMessage = {
			type: this.type,
			stack: this.stack,
			data: {
				userId: this.userId,
			},
		};

		return message;
	}
}
