import { HttpStatus } from '@nestjs/common';
import { BusinessError } from '@shared/common/error';
import { type Loggable, type LoggableMessage } from '@shared/common/loggable';

export class BoardImportFileTooLargeLoggableException extends BusinessError implements Loggable {
	constructor(
		private readonly sourceType: string,
		private readonly maxSizeInBytes: number
	) {
		super(
			{
				type: 'BOARD_IMPORT_FILE_TOO_LARGE',
				title: 'Board Import File Too Large',
				defaultMessage: 'The file is too large for the import.',
			},
			HttpStatus.PAYLOAD_TOO_LARGE,
			{ maxSizeInBytes }
		);
	}

	public getLogMessage(): LoggableMessage {
		const message: LoggableMessage = {
			type: this.type,
			stack: this.stack,
			data: {
				sourceType: this.sourceType,
				maxSizeInBytes: this.maxSizeInBytes,
			},
		};

		return message;
	}
}
