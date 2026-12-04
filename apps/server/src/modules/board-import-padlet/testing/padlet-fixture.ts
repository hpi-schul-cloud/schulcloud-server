import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The fixtures are recorded answers of the test boards of the team, reduced to the parts that the import reads.
// They contain no board of a user and no token. The id of the author is a placeholder.
export const readPadletFixture = (name: string): string => {
	const fixture = readFileSync(join(__dirname, 'fixtures', name), 'utf8');

	return fixture;
};
