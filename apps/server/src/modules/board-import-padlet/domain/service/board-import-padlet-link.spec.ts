import { parsePadletLink } from './board-import-padlet-link';

describe('parsePadletLink', () => {
	describe('when the link has the owner and the name of a Padlet', () => {
		const setup = () => {
			const link = 'https://padlet.com/owner/test-wall-s025kppyrqcsvl7gu4on';

			return { link };
		};

		it('should return the link', () => {
			const { link } = setup();

			const result = parsePadletLink(link);

			expect(result).toEqual(link);
		});
	});

	describe('when the link is the permanent link of a Padlet', () => {
		const setup = () => {
			const link = 'https://padlet.com/padlets/s025kppyrqcsvl7gu4on';

			return { link };
		};

		it('should return the link', () => {
			const { link } = setup();

			const result = parsePadletLink(link);

			expect(result).toEqual(link);
		});
	});

	describe('when the link is on a subdomain of an organization', () => {
		const setup = () => {
			const link = 'https://school.padlet.org/owner/test-wall-s025kppyrqcsvl7gu4on';

			return { link };
		};

		it('should keep the host', () => {
			const { link } = setup();

			const result = parsePadletLink(link);

			expect(result).toEqual(link);
		});
	});

	describe('when the link has a query and a fragment', () => {
		const setup = () => {
			const pageUrl = 'https://padlet.com/owner/test-wall-s025kppyrqcsvl7gu4on';
			const link = `${pageUrl}?utm_source=share#section`;

			return { link, pageUrl };
		};

		it('should return the link without them', () => {
			const { link, pageUrl } = setup();

			const result = parsePadletLink(link);

			expect(result).toEqual(pageUrl);
		});
	});

	describe.each([
		{ name: 'is not a URL', link: 'padlet' },
		{ name: 'has no path', link: 'https://padlet.com' },
		{ name: 'has only slashes as path', link: 'https://padlet.com//' },
		{ name: 'points to the interface of Padlet', link: 'https://padlet.com/api/10/wishes?wall_hashid=board_1' },
		{ name: 'points to the interface of Padlet in uppercase', link: 'https://padlet.com/API/10/wishes' },
		{ name: 'points to an internal path', link: 'https://padlet.com/_/realtime' },
		{ name: 'points to an asset', link: 'https://padlet.com/assets/app.js' },
		{ name: 'points to a static file', link: 'https://padlet.com/static/logo.png' },
	])('when the link $name', ({ link }) => {
		it('should return undefined', () => {
			const result = parsePadletLink(link);

			expect(result).toBeUndefined();
		});
	});
});
