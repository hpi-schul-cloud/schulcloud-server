import { BoardImportFileTooLargeLoggableException } from './board-import-file-too-large.loggable-exception';

describe(BoardImportFileTooLargeLoggableException.name, () => {
	const setup = () => {
		const sourceType = 'test-source';
		const maxSizeInBytes = 1024;
		const exception = new BoardImportFileTooLargeLoggableException(sourceType, maxSizeInBytes);

		return { exception, sourceType, maxSizeInBytes };
	};

	it('should have the status 413', () => {
		const { exception } = setup();

		expect(exception.getStatus()).toEqual(413);
	});

	it('should have the size limit in the details', () => {
		const { exception, maxSizeInBytes } = setup();

		expect(exception.details).toEqual({ maxSizeInBytes });
	});

	describe('getLogMessage', () => {
		it('should return the log message without the content of the file', () => {
			const { exception, sourceType, maxSizeInBytes } = setup();

			const result = exception.getLogMessage();

			expect(result).toEqual({ type: exception.type, stack: exception.stack, data: { sourceType, maxSizeInBytes } });
		});
	});
});
