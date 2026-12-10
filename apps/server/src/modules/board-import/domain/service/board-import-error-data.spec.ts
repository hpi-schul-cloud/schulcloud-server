import { AxiosError, AxiosHeaders } from 'axios';
import { BoardImportSourceTemporaryError } from '../error';
import { getBoardImportErrorData } from './board-import-error-data';

describe('getBoardImportErrorData', () => {
	describe('when the error is a temporary error of the source', () => {
		const setup = () => {
			const error = new BoardImportSourceTemporaryError('temporary status after all retries', 503);
			const expected = {
				errorType: BoardImportSourceTemporaryError.name,
				errorCode: undefined,
				errorDetail: error.detail,
				status: error.status,
			};

			return { error, expected };
		};

		it('should give the type, the detail and the status', () => {
			const { error, expected } = setup();

			const result = getBoardImportErrorData(error);

			expect(result).toEqual(expected);
		});
	});

	describe('when the error is an axios error with an answer', () => {
		const setup = () => {
			const config = { url: 'https://board.example/api', headers: new AxiosHeaders() };
			const response = { status: 403, statusText: 'Forbidden', data: 'contents', headers: {}, config };
			const error = new AxiosError('failed for https://board.example/api', 'ERR_BAD_REQUEST', config, {}, response);
			const expected = {
				errorType: AxiosError.name,
				errorCode: 'ERR_BAD_REQUEST',
				errorDetail: undefined,
				status: response.status,
			};

			return { error, expected };
		};

		it('should give the type, the code and the status, without the URL', () => {
			const { error, expected } = setup();

			const result = getBoardImportErrorData(error);

			expect(result).toEqual(expected);
		});
	});

	describe('when the error has a numeric code', () => {
		const setup = () => {
			const error = Object.assign(new Error('E11000 duplicate key'), { code: 11000 });
			const expected = { errorType: Error.name, errorCode: '11000', errorDetail: undefined, status: undefined };

			return { error, expected };
		};

		it('should give the type and the code', () => {
			const { error, expected } = setup();

			const result = getBoardImportErrorData(error);

			expect(result).toEqual(expected);
		});
	});

	describe('when the code of the error is not a constant', () => {
		const setup = () => {
			const error = Object.assign(new TypeError('failed'), { code: 'failed for https://source.example' });
			const expected = { errorType: TypeError.name, errorCode: undefined, errorDetail: undefined, status: undefined };

			return { error, expected };
		};

		it('should give only the type', () => {
			const { error, expected } = setup();

			const result = getBoardImportErrorData(error);

			expect(result).toEqual(expected);
		});
	});

	describe('when the value is no error', () => {
		const setup = () => {
			const value = 'https://source.example';
			const expected = { errorType: 'string', errorCode: undefined, errorDetail: undefined, status: undefined };

			return { value, expected };
		};

		it('should give only the type of the value', () => {
			const { value, expected } = setup();

			const result = getBoardImportErrorData(value);

			expect(result).toEqual(expected);
		});
	});
});
