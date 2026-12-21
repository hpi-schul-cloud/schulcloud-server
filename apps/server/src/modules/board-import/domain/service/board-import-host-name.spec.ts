import { isHostEntry, isHostInEntry, isHostName } from './board-import-host-name';

describe('board-import-host-name', () => {
	describe('isHostName', () => {
		it.each([
			['source.example', true],
			['www.source.example', true],
			['my-source.example', true],
			['source', false],
			['source.example.', false],
			['.source.example', false],
			['source..example', false],
			['-source.example', false],
			['Source.example', false],
			['192.168.0.1', false],
			['*.source.example', false],
			['', false],
		])('should give for %j the result %j', (host, expected) => {
			const result = isHostName(host);

			expect(result).toEqual(expected);
		});
	});

	describe('isHostEntry', () => {
		it.each([
			['source.example', true],
			['*.source.example', true],
			['*.example', false],
			['*source.example', false],
			['*.*.source.example', false],
			['www.*.example', false],
			['*.', false],
			['192.168.0.1', false],
		])('should give for %j the result %j', (entry, expected) => {
			const result = isHostEntry(entry);

			expect(result).toEqual(expected);
		});
	});

	describe('isHostInEntry', () => {
		it.each([
			['source.example', 'source.example', true],
			['www.source.example', 'source.example', false],
			['other.example', 'source.example', false],
			['www.source.example', '*.source.example', true],
			['a.b.source.example', '*.source.example', true],
			['source.example', '*.source.example', false],
			['notsource.example', '*.source.example', false],
			['source.example.other.example', '*.source.example', false],
		])('should give for the host %j and the entry %j the result %j', (host, entry, expected) => {
			const result = isHostInEntry(host, entry);

			expect(result).toEqual(expected);
		});
	});
});
