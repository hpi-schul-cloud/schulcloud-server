import { toSafeLinkUrl } from './board-import-link-url';

describe('toSafeLinkUrl', () => {
	it.each([
		['https://source.example/page?a=1#part', 'https://source.example/page?a=1#part'],
		['http://source.example', 'http://source.example/'],
		['  https://source.example/  ', 'https://source.example/'],
		['HTTPS://Source.Example/Page', 'https://source.example/Page'],
		['mailto:person@source.example', 'mailto:person@source.example'],
		['source.example/page', 'https://source.example/page'],
		['//source.example/page', 'https://source.example/page'],
	])('should give for %j the address %j', (sourceUrl, expected) => {
		const result = toSafeLinkUrl(sourceUrl);

		expect(result).toEqual(expected);
	});

	it.each([
		['/page'],
		['./page'],
		['../page'],
		['#part'],
		['?a=1'],
		['javascript:alert(1)'],
		['data:text/html,content'],
		['ftp://source.example/file'],
		['tel:+49123456'],
		['sms:+49123456'],
		['https://'],
		[''],
	])('should give no address for %j', (sourceUrl) => {
		const result = toSafeLinkUrl(sourceUrl);

		expect(result).toBeUndefined();
	});
});
