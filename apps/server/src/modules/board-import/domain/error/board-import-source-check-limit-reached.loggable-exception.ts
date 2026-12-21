import { HttpStatus } from '@nestjs/common';
import { BusinessError } from '@shared/common/error';
import { type Loggable, type LoggableMessage } from '@shared/common/loggable';
import { type EntityId } from '@shared/domain/types';

export class BoardImportSourceCheckLimitReachedLoggableException extends BusinessError implements Loggable {
	constructor(private readonly userId: EntityId) {
		super(
			{
				type: 'BOARD_IMPORT_SOURCE_CHECK_LIMIT_REACHED',
				title: 'Board Import Source Check Limit Reached',
				defaultMessage: 'This user checked too many import sources in a short time or at the same time.',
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
