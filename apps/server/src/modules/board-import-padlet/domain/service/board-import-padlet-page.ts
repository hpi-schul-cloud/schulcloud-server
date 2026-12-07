import { load } from 'cheerio';

export interface PadletPreloadLinks {
	startingStateUrl: string;
	postsUrl: string;
}

const STARTING_STATE_LINK_ID = 'starting-state-preload';
// Padlet names a post "wish".
const POSTS_LINK_ID = 'wishes-preload';

// The page of a Padlet names the addresses of its data. The versions in these addresses change, so the import reads
// the addresses from the page. A page without them is not a Padlet that a visitor can read.
export const findPadletPreloadLinks = (html: string, pageUrl: string): PadletPreloadLinks | undefined => {
	const page = load(html);
	const findUrl = (id: string): string | undefined => {
		const href = page(`link[id="${id}"]`).first().attr('href');
		const url =
			href !== undefined && href !== '' && URL.canParse(href, pageUrl) ? new URL(href, pageUrl).href : undefined;

		return url;
	};

	const startingStateUrl = findUrl(STARTING_STATE_LINK_ID);
	const postsUrl = findUrl(POSTS_LINK_ID);
	if (startingStateUrl === undefined || postsUrl === undefined) {
		return undefined;
	}

	const links: PadletPreloadLinks = { startingStateUrl, postsUrl };

	return links;
};
