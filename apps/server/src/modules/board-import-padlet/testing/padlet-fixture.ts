import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The JSON fixtures are the full recorded answers of the test boards of the team. Only the tokens, the keys and the
// data of the accounts of the owner and the visitor are replaced with placeholders. The pages are reduced to the
// parts that the import reads. The fixtures contain no board of a user.
export const readPadletFixture = (name: string): string => {
	const fixture = readFileSync(join(__dirname, 'fixtures', name), 'utf8');

	return fixture;
};
