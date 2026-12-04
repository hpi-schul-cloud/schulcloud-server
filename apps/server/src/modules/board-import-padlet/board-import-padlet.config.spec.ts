import { validateSync } from 'class-validator';
import { BoardImportPadletConfig } from './board-import-padlet.config';

describe(BoardImportPadletConfig.name, () => {
	describe('boardHosts', () => {
		const setup = (boardHosts?: string[]) => {
			const config = new BoardImportPadletConfig();
			if (boardHosts) {
				config.boardHosts = boardHosts;
			}

			return { config };
		};

		describe('when no value is set', () => {
			it('should permit the Padlet domains and their subdomains', () => {
				const { config } = setup();

				const errors = validateSync(config);

				expect(errors).toHaveLength(0);
				expect(config.boardHosts).toEqual(['padlet.com', '*.padlet.com', 'padlet.org', '*.padlet.org']);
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
