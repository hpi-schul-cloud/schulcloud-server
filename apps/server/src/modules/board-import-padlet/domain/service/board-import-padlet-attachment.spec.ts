import { IntermediateElementType } from '@modules/board-import';
import { readPadletFixture } from '../../testing';
import { mapPadletAttachment } from './board-import-padlet-attachment';
import { isJsonObject, type JsonObject, toJsonObjects } from './padlet-json';

describe('mapPadletAttachment', () => {
	const isFileOfSource = (): boolean => true;
	const isNoFileOfSource = (): boolean => false;
	const readPost = (board: string, subject: string): JsonObject => {
		const value: unknown = JSON.parse(readPadletFixture(`posts-${board}.json`));
		const posts = isJsonObject(value) ? toJsonObjects(value.data) : [];
		const post = posts.map((item) => item.attributes).find((item) => isJsonObject(item) && item.subject === subject);

		return isJsonObject(post) ? post : {};
	};

	const pdfUrl = 'https://files.example/folder/My%20file.pdf';
	const pdfLink = { content_type: 'application/pdf', extension: 'pdf', size: 10, title: null };

	describe('when the post has no attachment', () => {
		const setup = () => {
			const post = readPost('grid', 'Red post');

			return { post };
		};

		it('should map no element', () => {
			const { post } = setup();

			const result = mapPadletAttachment(post, isFileOfSource);

			expect(result).toBeUndefined();
		});
	});

	describe('when the attachment is an uploaded image', () => {
		const setup = () => {
			const post = readPost('grid', 'Oopsie');
			const expectedElement = {
				type: IntermediateElementType.FILE,
				name: 'img1.jpg',
				url: post.attachment,
				mimeType: 'image/jpeg',
				sizeInBytes: 133462,
			};

			return { post, expectedElement };
		};

		it('should map a file with the title of Padlet and the extension as the name', () => {
			const { post, expectedElement } = setup();

			const result = mapPadletAttachment(post, isFileOfSource);

			expect(result).toEqual(expectedElement);
		});
	});

	describe('when the attachment is an image of the AI function', () => {
		const setup = () => {
			const post = readPost('shelf', 'Mjamjam');
			const expectedElement = {
				type: IntermediateElementType.FILE,
				name: 'cb125ecd3f6a8d8a5dd5481bad540e10.png',
				url: post.attachment,
				mimeType: 'image/png',
				sizeInBytes: 1833240,
				alternativeText: 'Fat bat eating paella',
			};

			return { post, expectedElement };
		};

		it('should map a file with the alternative text', () => {
			const { post, expectedElement } = setup();

			const result = mapPadletAttachment(post, isFileOfSource);

			expect(result).toEqual(expectedElement);
		});
	});

	describe('when the attachment is a GIF of another host', () => {
		const setup = () => {
			const post = readPost('grid', 'Bum');
			const expectedElement = {
				type: IntermediateElementType.FILE,
				name: 'giphy.gif',
				url: post.attachment,
				mimeType: 'image/gif',
				sizeInBytes: 3100877,
				alternativeText: 'fallas',
			};

			return { post, expectedElement };
		};

		it('should map a file and add no second extension to the name', () => {
			const { post, expectedElement } = setup();

			const result = mapPadletAttachment(post, isFileOfSource);

			expect(result).toEqual(expectedElement);
		});
	});

	describe('when the attachment is an address without data of Padlet', () => {
		const setup = () => {
			const post = readPost('grid', 'FWU');
			const expectedElement = { type: IntermediateElementType.LINK, url: 'https://fwu.de' };

			return { post, expectedElement };
		};

		it('should map a link', () => {
			const { post, expectedElement } = setup();

			const result = mapPadletAttachment(post, isFileOfSource);

			expect(result).toEqual(expectedElement);
		});
	});

	describe('when the attachment is a place', () => {
		const setup = () => {
			const post = readPost('grid', 'Grünwald');
			const expectedElement = { type: IntermediateElementType.LOCATION, name: 'fwu' };

			return { post, expectedElement };
		};

		it('should map a location with the place that the address of the map image names', () => {
			const { post, expectedElement } = setup();

			const result = mapPadletAttachment(post, isFileOfSource);

			expect(result).toEqual(expectedElement);
		});
	});

	describe('when the address of the map image names no place', () => {
		const setup = () => {
			const post = { attachment: 'https://google-maps-static-proxy-f80f.padlet.workers.dev/?size=640x480' };
			const expectedElement = { type: IntermediateElementType.LOCATION, name: '' };

			return { post, expectedElement };
		};

		it('should map a location without a name', () => {
			const { post, expectedElement } = setup();

			const result = mapPadletAttachment(post, isFileOfSource);

			expect(result).toEqual(expectedElement);
		});
	});

	describe('when the content at the address is a page', () => {
		const setup = () => {
			const url = 'https://page.example/article';
			const post = { attachment: url, attachment_link: { content_type: 'text/html; charset=utf-8', title: 'Article' } };
			const expectedElement = { type: IntermediateElementType.LINK, url };

			return { post, expectedElement };
		};

		it('should map a link', () => {
			const { post, expectedElement } = setup();

			const result = mapPadletAttachment(post, isFileOfSource);

			expect(result).toEqual(expectedElement);
		});
	});

	describe('when Padlet shows the page at the address in the post', () => {
		const setup = () => {
			const url = 'https://video.example/watch?v=1';
			const post = {
				attachment: url,
				attachment_link: {
					content_type: 'text/html',
					embed_code: '<iframe src="https://video.example/embed/1"></iframe>',
				},
			};
			const expectedElement = { type: IntermediateElementType.LINK, url, embedded: true };

			return { post, expectedElement };
		};

		it('should map an embedded link', () => {
			const { post, expectedElement } = setup();

			const result = mapPadletAttachment(post, isFileOfSource);

			expect(result).toEqual(expectedElement);
		});
	});

	describe('when the content at the address is not a page and not an image', () => {
		const setup = () => {
			const caption = 'The caption';
			const post = { attachment: ` ${pdfUrl} `, attachment_caption: caption, attachment_link: pdfLink };
			const expectedElement = {
				type: IntermediateElementType.FILE,
				name: 'My file.pdf',
				url: pdfUrl,
				mimeType: pdfLink.content_type,
				sizeInBytes: pdfLink.size,
				caption,
			};

			return { post, expectedElement };
		};

		it('should map a file with the caption and the name of the address', () => {
			const { post, expectedElement } = setup();

			const result = mapPadletAttachment(post, isFileOfSource);

			expect(result).toEqual(expectedElement);
		});
	});

	describe('when the content is not on a file host of Padlet', () => {
		const setup = () => {
			const post = { attachment: pdfUrl, attachment_link: pdfLink };
			const expectedElement = { type: IntermediateElementType.LINK, url: pdfUrl };

			return { post, expectedElement };
		};

		it('should map a link', () => {
			const { post, expectedElement } = setup();

			const result = mapPadletAttachment(post, isNoFileOfSource);

			expect(result).toEqual(expectedElement);
		});
	});

	describe('when the title of a file has a path separator', () => {
		const setup = () => {
			const post = { attachment: pdfUrl, attachment_link: { ...pdfLink, title: 'a/b\\c', extension: '' } };
			const expectedName = 'a-b-c';

			return { post, expectedName };
		};

		it('should replace the separator in the name', () => {
			const { post, expectedName } = setup();

			const result = mapPadletAttachment(post, isFileOfSource);

			expect(result).toEqual(expect.objectContaining({ name: expectedName }));
		});
	});

	describe('when the address of a file has no name', () => {
		const setup = () => {
			const post = { attachment: 'https://files.example/', attachment_link: { ...pdfLink, size: '10' } };
			const expectedName = 'file.pdf';

			return { post, expectedName };
		};

		it('should use a fallback name and map no size that is not a number', () => {
			const { post, expectedName } = setup();

			const result = mapPadletAttachment(post, isFileOfSource);

			expect(result).toEqual(expect.objectContaining({ name: expectedName, sizeInBytes: undefined }));
		});
	});

	describe('when the name in the address of a file is not decodable', () => {
		const setup = () => {
			const expectedName = '%E0%A4%A.pdf';
			const post = { attachment: `https://files.example/${expectedName}`, attachment_link: pdfLink };

			return { post, expectedName };
		};

		it('should use the name as the address has it', () => {
			const { post, expectedName } = setup();

			const result = mapPadletAttachment(post, isFileOfSource);

			expect(result).toEqual(expect.objectContaining({ name: expectedName }));
		});
	});

	describe('when the attachment is not a parseable address', () => {
		const setup = () => {
			const post = { attachment: 'not an address', attachment_link: pdfLink };
			const expectedElement = { type: IntermediateElementType.LINK, url: post.attachment };

			return { post, expectedElement };
		};

		it('should map a link with the value of the source', () => {
			const { post, expectedElement } = setup();

			const result = mapPadletAttachment(post, isFileOfSource);

			expect(result).toEqual(expectedElement);
		});
	});
});
