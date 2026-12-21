import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The fixtures are exports of the own test board, in full or shortened. They contain no data of real users.
export const readEdumapsFixture = (name: string): string => {
	const fixture = readFileSync(join(__dirname, 'fixtures', name), 'utf8');

	return fixture;
};
