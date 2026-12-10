import { type HttpExceptionOptions, InternalServerErrorException } from '@nestjs/common';
import { type ErrorLogMessage } from '@shared/common/error';
import { type Loggable } from '@shared/common/loggable';
import { type EtherpadErrorType, type EtherpadParams } from '../interface';

export class EtherpadErrorLoggableException extends InternalServerErrorException implements Loggable {
	constructor(
		private readonly type: EtherpadErrorType,
		private readonly payload: EtherpadParams,
		private readonly originalMessage: string | undefined,
		private readonly exceptionOptions: HttpExceptionOptions
	) {
		super(type, exceptionOptions);
	}

	public getLogMessage(): ErrorLogMessage {
		const { userId, parentId, groupId, padId } = this.payload;

		const message: ErrorLogMessage = {
			type: this.type,
			stack: this.stack,
			data: {
				userId,
				parentId,
				groupId,
				padId,
				originalMessage: this.originalMessage,
			},
		};

		return message;
	}
}
