import { type IntermediateElement, IntermediateElementType } from '@modules/board-import';
import { type JsonObject, toObject, toOptionalText, toText } from './padlet-json';

// Padlet gives a place as the address of a map image. The address names the place that the user searched for.
const MAP_IMAGE_HOST_PATTERN = /^google-maps-static-proxy[a-z0-9-]*\.padlet\.workers\.dev$/;
const MAP_IMAGE_PLACE_PARAM = 'center';

const PAGE_CONTENT_TYPE_PATTERN = /^(text\/html|application\/xhtml\+xml)\b/i;
const PATH_SEPARATORS = /[\\/]/g;
const FILE_NAME_FALLBACK = 'file';
// Padlet shows a page in the post when it has a frame for the page, for example for a video of a video site.
const FRAME_PATTERN = /<iframe\b/i;

const toNameOfAddress = (url: URL): string => {
	const lastSegment = url.pathname.split('/').pop() ?? '';
	try {
		const name = decodeURIComponent(lastSegment);

		return name;
	} catch {
		return lastSegment;
	}
};

// Padlet shows the title of an upload without the extension of the file.
const toFileName = (link: JsonObject, url: URL): string => {
	const title = toText(link.title).trim() || toNameOfAddress(url) || FILE_NAME_FALLBACK;
	const name = title.replace(PATH_SEPARATORS, '-');
	const extension = toText(link.extension);
	const hasExtension = extension === '' || name.toLowerCase().endsWith(`.${extension.toLowerCase()}`);
	const fileName = hasExtension ? name : `${name}.${extension}`;

	return fileName;
};

const mapFile = (post: JsonObject, link: JsonObject, url: URL): IntermediateElement => {
	const attachmentProps = toObject(toObject(post.wish_content).attachment_props);
	const file: IntermediateElement = {
		type: IntermediateElementType.FILE,
		name: toFileName(link, url),
		url: url.href,
		mimeType: toOptionalText(link.content_type),
		sizeInBytes: typeof link.size === 'number' ? link.size : undefined,
		caption: toOptionalText(post.attachment_caption),
		alternativeText: toOptionalText(attachmentProps.alternative_text),
	};

	return file;
};

// Padlet names the type of the content at the address of an attachment. Content that is not a page and that is on a
// file host of Padlet is a file of the source. Each other address is a link that the user added to the post.
export const mapPadletAttachment = (
	post: JsonObject,
	isFileOfSource: (url: string) => boolean
): IntermediateElement | undefined => {
	const address = toText(post.attachment).trim();
	if (address === '') {
		return undefined;
	}

	const url = URL.canParse(address) ? new URL(address) : undefined;
	if (url !== undefined && MAP_IMAGE_HOST_PATTERN.test(url.hostname)) {
		const locationElement: IntermediateElement = {
			type: IntermediateElementType.LOCATION,
			name: url.searchParams.get(MAP_IMAGE_PLACE_PARAM) ?? '',
		};

		return locationElement;
	}

	const link = toObject(post.attachment_link);
	const contentType = toText(link.content_type);
	if (
		url !== undefined &&
		contentType !== '' &&
		!PAGE_CONTENT_TYPE_PATTERN.test(contentType) &&
		isFileOfSource(url.href)
	) {
		const file = mapFile(post, link, url);

		return file;
	}

	const linkElement: IntermediateElement = {
		type: IntermediateElementType.LINK,
		url: address,
		...(FRAME_PATTERN.test(toText(link.embed_code)) && { embedded: true }),
	};

	return linkElement;
};
