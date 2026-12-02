// The first path segment of these addresses is not the owner of a Padlet.
const RESERVED_FIRST_SEGMENTS = new Set(['api', '_', 'assets', 'static']);

// Returns the address of the page of the Padlet, without query and fragment. A share link has the form
// https://padlet.com/<owner>/<name>-<id> or https://padlet.com/padlets/<id>.
export const parsePadletLink = (link: string): string | undefined => {
	if (!URL.canParse(link)) {
		return undefined;
	}

	const url = new URL(link);
	const [firstSegment] = url.pathname.split('/').filter((segment) => segment !== '');
	if (firstSegment === undefined || RESERVED_FIRST_SEGMENTS.has(firstSegment.toLowerCase())) {
		return undefined;
	}

	const pageUrl = `${url.origin}${url.pathname}`;

	return pageUrl;
};
