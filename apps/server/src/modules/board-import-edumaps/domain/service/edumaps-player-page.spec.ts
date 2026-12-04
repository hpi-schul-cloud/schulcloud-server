import { findEdumapsMediaFileAddress } from './edumaps-player-page';

describe('findEdumapsMediaFileAddress', () => {
	const pageAddress = 'https://www.edumaps.de/file/123.mp4/key';

	const setupPage = (player: string) => {
		const page = `<!DOCTYPE html><html lang="de"><head><title>Mediafile</title></head><body><div>${player}</div></body></html>`;

		return { page };
	};

	describe('when the page has a video player with a source', () => {
		it('should give the address of the file on the host of the page', () => {
			const { page } = setupPage(
				'<video id="videoplay" preload="metadata" poster="/img/logo/80.png" controls autoplay>' +
					'<source src="/u/1/123.mp4" type="video/mp4"></video>'
			);

			const result = findEdumapsMediaFileAddress(page, pageAddress);

			expect(result).toEqual('https://www.edumaps.de/u/1/123.mp4');
		});
	});

	describe('when the page has an audio player with a source', () => {
		it('should give the address of the file', () => {
			const { page } = setupPage(
				'<audio controls preload autoplay><source src="/u/1/456.mp3" type="audio/mpeg"></audio>'
			);

			const result = findEdumapsMediaFileAddress(page, 'https://www.edumaps.de/file/456.mp3/key');

			expect(result).toEqual('https://www.edumaps.de/u/1/456.mp3');
		});
	});

	describe('when the player has the address in its own attribute', () => {
		it('should give the address of the file', () => {
			const { page } = setupPage('<video src="https://playout.edumaps.de/mp4/1.mp4"></video>');

			const result = findEdumapsMediaFileAddress(page, pageAddress);

			expect(result).toEqual('https://playout.edumaps.de/mp4/1.mp4');
		});
	});

	describe('when the player has more than one source', () => {
		it('should give the address of the first source', () => {
			const { page } = setupPage('<video><source src="/u/1/a.webm"><source src="/u/1/b.mp4"></video>');

			const result = findEdumapsMediaFileAddress(page, pageAddress);

			expect(result).toEqual('https://www.edumaps.de/u/1/a.webm');
		});
	});

	describe('when the first source of the player is not a file that the worker can load', () => {
		it('should give the address of the next source', () => {
			const { page } = setupPage(
				'<video src=""><source src="https://evil.example/a.webm"><source src="/u/1/b.mp4"></video>'
			);

			const result = findEdumapsMediaFileAddress(page, pageAddress);

			expect(result).toEqual('https://www.edumaps.de/u/1/b.mp4');
		});
	});

	describe('when the page has no address of a file', () => {
		it.each([
			['an empty page', ''],
			['a page without a player', '<p>Not found</p>'],
			['a player without a source', '<video controls></video>'],
			['a source without an address', '<video><source type="video/mp4"></video>'],
			['a source outside a player', '<source src="/u/1/123.mp4">'],
			['an image', '<img src="/u/1/123.png">'],
		])('should give undefined for %s', (_name, player) => {
			const { page } = setupPage(player);

			const result = findEdumapsMediaFileAddress(page, pageAddress);

			expect(result).toBeUndefined();
		});
	});

	describe('when the page is the target of a redirect and a source gives the page itself', () => {
		const redirectedPageAddress = 'https://www.edumaps.de/player/123/?id=1';

		it.each([
			['an empty address', ''],
			['an address with only spaces', '  '],
			['a hash', '#'],
			['a hash with a name', '#video'],
			['an empty query', '?'],
			['another query', '?id=2'],
			['the address of the page', redirectedPageAddress],
		])('should skip %s and give the address of the next source', (_name, source) => {
			const { page } = setupPage(`<video src="${source}"><source src="${source}"><source src="/u/1/123.mp4"></video>`);

			const result = findEdumapsMediaFileAddress(page, redirectedPageAddress);

			expect(result).toEqual('https://www.edumaps.de/u/1/123.mp4');
		});
	});

	describe('when the address of the source is not a file that the worker can load', () => {
		it.each([
			['another host', 'https://evil.example/u/1/123.mp4'],
			['another host without a scheme', '//evil.example/u/1/123.mp4'],
			['a subdomain that is not a file host', 'https://team.edumaps.de/u/1/123.mp4'],
			['HTTP', 'http://www.edumaps.de/u/1/123.mp4'],
			['a port', 'https://www.edumaps.de:8443/u/1/123.mp4'],
			['a user name', 'https://user@www.edumaps.de/u/1/123.mp4'],
			['another scheme', 'file:///etc/passwd'],
			['an address that is not valid', 'https://['],
			['the link of an uploaded file', '/file/789.mp4/key'],
		])('should give undefined for %s', (_name, source) => {
			const { page } = setupPage(`<video><source src="${source}"></video>`);

			const result = findEdumapsMediaFileAddress(page, pageAddress);

			expect(result).toBeUndefined();
		});
	});
});
