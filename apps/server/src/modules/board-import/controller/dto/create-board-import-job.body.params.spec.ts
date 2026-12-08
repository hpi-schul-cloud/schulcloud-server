import { ErrorLoggable } from '@infra/error';
import { ApiValidationError } from '@shared/common/error';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { boardImportJobFactory } from '../../testing';
import { CreateBoardImportJobBodyParams } from './create-board-import-job.body.params';

describe(CreateBoardImportJobBodyParams.name, () => {
	const validateBody = async (source: Record<string, unknown>) => {
		const { target } = boardImportJobFactory.build();
		const bodyParams = plainToInstance(CreateBoardImportJobBodyParams, {
			...source,
			targetType: target.type,
			targetId: target.id,
		});
		const validationErrors = await validate(bodyParams);
		const invalidProperties = validationErrors.map((validationError) => validationError.property);

		return { validationErrors, invalidProperties };
	};

	describe('when only the link is given', () => {
		const setup = async () => {
			const { invalidProperties } = await validateBody({ link: 'https://source.example/board/1' });

			return { invalidProperties };
		};

		it('should be valid', async () => {
			const { invalidProperties } = await setup();

			expect(invalidProperties).toEqual([]);
		});
	});

	describe('when the source type and the content of a file are given', () => {
		const setup = async () => {
			const { invalidProperties } = await validateBody({
				sourceType: 'file-source',
				content: '{"title":"Test board"}',
			});

			return { invalidProperties };
		};

		it('should be valid', async () => {
			const { invalidProperties } = await setup();

			expect(invalidProperties).toEqual([]);
		});
	});

	describe('when the content of a file is given without the source type', () => {
		const setup = async () => {
			const { invalidProperties } = await validateBody({ content: '{"title":"Test board"}' });

			return { invalidProperties };
		};

		it('should not accept the missing source type', async () => {
			const { invalidProperties } = await setup();

			expect(invalidProperties).toEqual(['sourceType']);
		});
	});

	describe('when the source type is given without a link and without the content of a file', () => {
		const setup = async () => {
			const { invalidProperties } = await validateBody({ sourceType: 'file-source' });

			return { invalidProperties };
		};

		it('should not accept the missing link', async () => {
			const { invalidProperties } = await setup();

			expect(invalidProperties).toEqual(['link']);
		});
	});

	describe('when no link and no content of a file are given', () => {
		const setup = async () => {
			const { invalidProperties } = await validateBody({});

			return { invalidProperties };
		};

		it('should not accept the missing link', async () => {
			const { invalidProperties } = await setup();

			expect(invalidProperties).toEqual(['link']);
		});
	});

	describe('when the content of a file is an empty string', () => {
		const setup = async () => {
			const { invalidProperties } = await validateBody({ sourceType: 'file-source', content: '' });

			return { invalidProperties };
		};

		it('should not accept the content', async () => {
			const { invalidProperties } = await setup();

			expect(invalidProperties).toEqual(['content']);
		});
	});

	describe('when the content of a file is not a string', () => {
		const setup = async () => {
			const secret = 'secret-content';
			const { validationErrors, invalidProperties } = await validateBody({
				sourceType: 'file-source',
				content: [secret],
			});
			const errorLoggable = new ErrorLoggable(new ApiValidationError(validationErrors));

			return { secret, invalidProperties, errorLoggable };
		};

		it('should not accept the content', async () => {
			const { invalidProperties } = await setup();

			expect(invalidProperties).toEqual(['content']);
		});

		it('should not log the content', async () => {
			const { secret, errorLoggable } = await setup();

			const logMessage = errorLoggable.getLogMessage();

			expect(logMessage).toEqual(expect.objectContaining({ validationErrors: [expect.not.stringContaining(secret)] }));
		});
	});

	describe('when the link is not valid', () => {
		const setup = async () => {
			const link = 'http://user:secret-token@example.com/board';
			const { target } = boardImportJobFactory.build();
			const bodyParams = plainToInstance(CreateBoardImportJobBodyParams, {
				link,
				targetType: target.type,
				targetId: target.id,
			});
			const validationErrors = await validate(bodyParams);
			const errorLoggable = new ErrorLoggable(new ApiValidationError(validationErrors));

			return { link, errorLoggable };
		};

		it('should not log the link', async () => {
			const { link, errorLoggable } = await setup();

			const logMessage = errorLoggable.getLogMessage();

			expect(logMessage).toEqual(expect.objectContaining({ validationErrors: [expect.not.stringContaining(link)] }));
		});
	});
});
