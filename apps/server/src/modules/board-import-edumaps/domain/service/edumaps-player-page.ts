import { load } from 'cheerio';
import { EDUMAPS_FILE_HOSTS, isEdumapsUploadLink } from './edumaps-content';

// A player page of the test board has about 1 kB.
export const EDUMAPS_PLAYER_PAGE_MAX_SIZE_IN_BYTES = 100 * 1024;

const MEDIA_SOURCE = 'video > source[src], audio > source[src], video[src], audio[src]';

// Another query or hash on the path of the page gives the page again, not a file.
const toPath = (url: URL): string => {
	const path = `${url.origin}${url.pathname}`;

	return path;
};

const toFileAddress = (source: string, pageAddress: string): string | undefined => {
	if (!URL.canParse(source, pageAddress)) {
		return undefined;
	}

	const url = new URL(source, pageAddress);
	const isFileOfEdumaps =
		toPath(url) !== toPath(new URL(pageAddress)) &&
		url.protocol === 'https:' &&
		url.port === '' &&
		url.username === '' &&
		url.password === '' &&
		EDUMAPS_FILE_HOSTS.includes(url.hostname) &&
		// The link of an uploaded file can give a page again and not a file.
		!isEdumapsUploadLink(url.href);
	const fileAddress = isFileOfEdumaps ? url.href : undefined;

	return fileAddress;
};

// Gives the address of the first file of a player of the page that the worker can load. Gives undefined when the
// page has no such file. The function does not throw.
export const findEdumapsMediaFileAddress = (page: string, pageAddress: string): string | undefined => {
	const sources = load(page)(MEDIA_SOURCE)
		.toArray()
		.map((element) => element.attribs.src);
	const fileAddress = sources
		.map((source) => toFileAddress(source, pageAddress))
		.find((address) => address !== undefined);

	return fileAddress;
};
