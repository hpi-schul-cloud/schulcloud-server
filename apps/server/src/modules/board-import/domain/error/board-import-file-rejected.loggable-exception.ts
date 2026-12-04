import { HttpStatus } from '@nestjs/common';
import { BusinessError, type ErrorType } from '@shared/common/error';
import { type Loggable, type LoggableMessage } from '@shared/common/loggable';

// A source throws this when the content of a file is not an export that it can import. The source gives the error
// type and the message. They must not contain content of the file.
export class BoardImportFileRejectedLoggableException extends BusinessError implements Loggable {
	constructor(errorType: ErrorType) {
		super(errorType, HttpStatus.BAD_REQUEST);
	}

	public getLogMessage(): LoggableMessage {
		const message: LoggableMessage = {
			type: this.type,
			stack: this.stack,
		};

		return message;
	}
}
