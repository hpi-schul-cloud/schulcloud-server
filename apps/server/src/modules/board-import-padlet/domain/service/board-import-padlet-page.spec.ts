import { readPadletFixture } from '../../testing';
import { findPadletPreloadLinks } from './board-import-padlet-page';

describe('findPadletPreloadLinks', () => {
	const pageUrl = 'https://padlet.com/owner/test-wall-s025kppyrqcsvl7gu4on';
	const buildPage = (...links: string[]): string => `<html><head>${links.join('')}</head><body></body></html>`;

	describe('when the page is the page of a Padlet', () => {
		const setup = () => {
			const html = readPadletFixture('page-shelf.html');
			const startingStateUrl = 'https://padlet.com/api/11/padlet_starting_state?token=recorded-token';
			const postsUrl = 'https://padlet.com/api/10/wishes?wall_hashid=board_LPEJn3dN0ZOeABxp&page_start=&v=1796209151';

			return { html, startingStateUrl, postsUrl };
		};

		it('should return the addresses of the starting state and the posts', () => {
			const { html, startingStateUrl, postsUrl } = setup();

			const result = findPadletPreloadLinks(html, pageUrl);

			expect(result).toEqual({ startingStateUrl, postsUrl });
		});
	});

	describe('when the page is on another host than the first request', () => {
		const setup = () => {
			const html = readPadletFixture('page-shelf.html');
			const redirectedPageUrl = 'https://school.padlet.org/owner/test-wall-s025kppyrqcsvl7gu4on';
			const host = 'school.padlet.org';

			return { html, redirectedPageUrl, host };
		};

		it('should resolve the addresses against the address of the page', () => {
			const { html, redirectedPageUrl, host } = setup();

			const result = findPadletPreloadLinks(html, redirectedPageUrl);

			expect(new URL(result?.startingStateUrl ?? pageUrl).host).toEqual(host);
			expect(new URL(result?.postsUrl ?? pageUrl).host).toEqual(host);
		});
	});

	describe('when a link has a full address', () => {
		const setup = () => {
			const startingStateUrl = 'https://api.padlet.com/api/12/padlet_starting_state';
			const postsUrl = 'https://api.padlet.com/api/12/wishes';
			const html = buildPage(
				`<link id="starting-state-preload" href="${startingStateUrl}">`,
				`<link id="wishes-preload" href="${postsUrl}">`
			);

			return { html, startingStateUrl, postsUrl };
		};

		it('should return that address', () => {
			const { html, startingStateUrl, postsUrl } = setup();

			const result = findPadletPreloadLinks(html, pageUrl);

			expect(result).toEqual({ startingStateUrl, postsUrl });
		});
	});

	describe.each([
		{ name: 'has no link to the starting state', html: buildPage('<link id="wishes-preload" href="/api/10/wishes">') },
		{
			name: 'has no link to the posts',
			html: buildPage('<link id="starting-state-preload" href="/api/11/padlet_starting_state">'),
		},
		{
			name: 'has a link without an address',
			html: buildPage('<link id="starting-state-preload">', '<link id="wishes-preload" href="/api/10/wishes">'),
		},
		{
			name: 'has a link with an empty address',
			html: buildPage('<link id="starting-state-preload" href="">', '<link id="wishes-preload" href="/api/10/wishes">'),
		},
		{
			name: 'has a link with an address that is not valid',
			html: buildPage(
				'<link id="starting-state-preload" href="https://:80">',
				'<link id="wishes-preload" href="/api/10/wishes">'
			),
		},
		{ name: 'is empty', html: '' },
	])('when the page $name', ({ html }) => {
		it('should return undefined', () => {
			const result = findPadletPreloadLinks(html, pageUrl);

			expect(result).toBeUndefined();
		});
	});
});
