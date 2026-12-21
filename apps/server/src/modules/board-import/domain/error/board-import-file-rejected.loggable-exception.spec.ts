import { type ErrorType } from '@shared/common/error';
import { BoardImportFileRejectedLoggableException } from './board-import-file-rejected.loggable-exception';

describe(BoardImportFileRejectedLoggableException.name, () => {
	const setup = () => {
		const errorType: ErrorType = {
			type: 'TEST_FILE_REJECTED',
			title: 'Test File Rejected',
			defaultMessage: 'The file is not an export.',
		};
		const exception = new BoardImportFileRejectedLoggableException(errorType);

		return { exception, errorType };
	};

	it('should have the status 400', () => {
		const { exception } = setup();

		expect(exception.getStatus()).toEqual(400);
	});

	it('should have the type, the title and the message of the error type', () => {
		const { exception, errorType } = setup();

		expect(exception.type).toEqual(errorType.type);
		expect(exception.title).toEqual(errorType.title);
		expect(exception.message).toEqual(errorType.defaultMessage);
	});

	describe('getLogMessage', () => {
		it('should return the log message without the content of the file', () => {
			const { exception, errorType } = setup();

			const result = exception.getLogMessage();

			expect(result).toEqual({ type: errorType.type, stack: exception.stack });
		});
	});
});
