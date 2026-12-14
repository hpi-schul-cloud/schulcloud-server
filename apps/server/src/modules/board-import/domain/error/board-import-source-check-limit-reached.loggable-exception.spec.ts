import { ObjectId } from '@mikro-orm/mongodb';
import { BoardImportSourceCheckLimitReachedLoggableException } from './board-import-source-check-limit-reached.loggable-exception';

describe(BoardImportSourceCheckLimitReachedLoggableException.name, () => {
	const setup = () => {
		const userId = new ObjectId().toHexString();
		const exception = new BoardImportSourceCheckLimitReachedLoggableException(userId);

		return { exception, userId };
	};

	it('should have the status 429', () => {
		const { exception } = setup();

		expect(exception.getStatus()).toEqual(429);
	});

	describe('getLogMessage', () => {
		it('should return the log message with the user', () => {
			const { exception, userId } = setup();

			const result = exception.getLogMessage();

			expect(result).toEqual({ type: exception.type, stack: exception.stack, data: { userId } });
		});
	});
});
