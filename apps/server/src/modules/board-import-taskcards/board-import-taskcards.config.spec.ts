import { validateSync } from 'class-validator';
import { BoardImportTaskcardsConfig } from './board-import-taskcards.config';

describe(BoardImportTaskcardsConfig.name, () => {
	describe('boardHosts', () => {
		const setup = (boardHosts?: string[]) => {
			const config = new BoardImportTaskcardsConfig();
			if (boardHosts) {
				config.boardHosts = boardHosts;
			}

			return { config };
		};

		describe('when no value is set', () => {
			it('should permit the TaskCards domains and their subdomains', () => {
				const { config } = setup();

				const errors = validateSync(config);

				expect(errors).toHaveLength(0);
				expect(config.boardHosts).toEqual(['taskcards.de', '*.taskcards.de', 'taskcards.app', '*.taskcards.app']);
			});
		});

		describe('when the list is empty', () => {
			it('should be invalid', () => {
				const { config } = setup([]);

				const errors = validateSync(config);

				expect(errors).toHaveLength(1);
				expect(errors[0].constraints).toHaveProperty('arrayNotEmpty');
			});
		});
	});

	describe('fileHosts', () => {
		const setup = (fileHosts?: string[]) => {
			const config = new BoardImportTaskcardsConfig();
			if (fileHosts) {
				config.fileHosts = fileHosts;
			}

			return { config };
		};

		describe('when no value is set', () => {
			it('should permit the host of the TaskCards attachments', () => {
				const { config } = setup();

				const errors = validateSync(config);

				expect(errors).toHaveLength(0);
				expect(config.fileHosts).toEqual(['taskcards.s3.hidrive.strato.com']);
			});
		});

		describe('when the list is empty', () => {
			it('should be invalid', () => {
				const { config } = setup([]);

				const errors = validateSync(config);

				expect(errors).toHaveLength(1);
				expect(errors[0].constraints).toHaveProperty('arrayNotEmpty');
			});
		});
	});
});
