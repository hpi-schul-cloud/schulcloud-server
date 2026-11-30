const SAFE_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);
const LEADING_PROTOCOL = /^([a-z][a-z\d+.-]*:\/\/|mailto:|tel:|sms:)/i;
// An address in the source board itself. It has no meaning in the board of the server. An address that starts with
// two slashes has a host, so it is not relative.
const RELATIVE_REFERENCE = /^(\/(?!\/)|[.#?])/;
const LEADING_SLASHES = /^\/\//;

// Gives the normalized URL, or undefined when the board must not get the link.
// An address without a protocol gets https, as in the link element and the editor of the client.
export const toSafeLinkUrl = (sourceUrl: string): string | undefined => {
	const trimmedUrl = sourceUrl.trim();
	if (RELATIVE_REFERENCE.test(trimmedUrl)) {
		return undefined;
	}

	const completeUrl = LEADING_PROTOCOL.test(trimmedUrl)
		? trimmedUrl
		: `https://${trimmedUrl.replace(LEADING_SLASHES, '')}`;
	if (!URL.canParse(completeUrl)) {
		return undefined;
	}

	const url = new URL(completeUrl);
	const safeUrl = SAFE_PROTOCOLS.has(url.protocol) ? url.toString() : undefined;

	return safeUrl;
};
