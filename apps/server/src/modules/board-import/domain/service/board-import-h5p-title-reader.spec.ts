import AdmZip from 'adm-zip';
import { Unzip } from 'fflate';
import { deflateRawSync } from 'node:zlib';
import {
	BoardImportH5pTitleReader,
	H5P_JSON_MAX_SIZE_IN_BYTES,
	H5P_TITLE_MAX_LENGTH,
} from './board-import-h5p-title-reader';

const METHOD_STORED = 0;
const METHOD_DEFLATED = 8;
const FLAG_DATA_DESCRIPTOR = 0x0008;

interface EntryOptions {
	name: string;
	content: Buffer;
	method?: number;
	flags?: number;
	// The size that the header names. Without it, the header names the size of the content.
	sizeInHeader?: number;
}

type DataDescriptorLength = 16 | 24;

const buildEntry = (options: EntryOptions): Buffer => {
	const { name, content, method = METHOD_STORED, flags = 0, sizeInHeader = content.length } = options;
	const nameBytes = Buffer.from(name, 'utf8');
	const header = Buffer.alloc(30);
	header.writeUInt32LE(0x04034b50, 0);
	header.writeUInt16LE(flags, 6);
	header.writeUInt16LE(method, 8);
	header.writeUInt32LE(sizeInHeader, 18);
	header.writeUInt32LE(sizeInHeader, 22);
	header.writeUInt16LE(nameBytes.length, 26);
	const entry = Buffer.concat([header, nameBytes, content]);

	return entry;
};

// An entry as a tool writes it that does not know the size when it writes the header.
const buildEntryWithDataDescriptor = (options: EntryOptions, descriptorLength: DataDescriptorLength = 16): Buffer => {
	const descriptor = Buffer.alloc(descriptorLength);
	descriptor.writeUInt32LE(0x08074b50, 0);
	descriptor.writeUInt32LE(options.content.length, 8);
	const entry = Buffer.concat([buildEntry({ ...options, flags: FLAG_DATA_DESCRIPTOR, sizeInHeader: 0 }), descriptor]);

	return entry;
};

const buildH5pJson = (title: unknown): Buffer => {
	const h5pJson = Buffer.from(JSON.stringify({ title, mainLibrary: 'H5P.TrueFalse' }), 'utf8');

	return h5pJson;
};

const directory = Buffer.from([0x50, 0x4b, 0x01, 0x02, 0, 0, 0, 0]);

const readTitle = (chunks: Buffer[]): string | undefined => {
	const reader = new BoardImportH5pTitleReader();
	for (const chunk of chunks) {
		reader.push(chunk);
	}

	return reader.title;
};

describe(BoardImportH5pTitleReader.name, () => {
	afterEach(() => {
		jest.restoreAllMocks();
	});

	describe('title', () => {
		describe('when the archive comes from a ZIP library', () => {
			const setup = () => {
				const title = 'True or false questions';
				const zip = new AdmZip();
				zip.addFile('content/content.json', Buffer.from('{"question":"?"}'.repeat(100)));
				zip.addFile('content/images/', Buffer.alloc(0));
				zip.addFile('h5p.json', buildH5pJson(title));
				zip.addFile('H5P.TrueFalse-1.8/library.json', Buffer.from('{}'));
				const archive = zip.toBuffer();

				return { title, archive };
			};

			it('should give the title of h5p.json', () => {
				const { title, archive } = setup();

				const result = readTitle([archive]);

				expect(result).toEqual(title);
			});

			it('should give the title when each byte is a chunk of its own', () => {
				const { title, archive } = setup();
				const chunks = Array.from(archive, (byte) => Buffer.from([byte]));

				const result = readTitle(chunks);

				expect(result).toEqual(title);
			});

			it('should give the title when a chunk ends inside the data of an entry', () => {
				const { title, archive } = setup();
				const chunks = [archive.subarray(0, 50), archive.subarray(50, 51), archive.subarray(51)];

				const result = readTitle(chunks);

				expect(result).toEqual(title);
			});
		});

		describe('when h5p.json is stored without compression', () => {
			const setup = () => {
				const title = 'Stored title';
				const archive = Buffer.concat([
					buildEntry({ name: 'content/content.json', content: Buffer.from('{}') }),
					buildEntry({ name: 'h5p.json', content: buildH5pJson(title) }),
					directory,
				]);

				return { title, archive };
			};

			it('should give the title', () => {
				const { title, archive } = setup();

				const result = readTitle([archive]);

				expect(result).toEqual(title);
			});
		});

		describe('when h5p.json has a data descriptor and the header names its size', () => {
			const setup = () => {
				const title = 'Title with data descriptor';
				const content = deflateRawSync(buildH5pJson(title));
				const descriptor = Buffer.alloc(16);
				descriptor.writeUInt32LE(0x08074b50, 0);
				const archive = Buffer.concat([
					buildEntry({ name: 'h5p.json', content, method: METHOD_DEFLATED, flags: FLAG_DATA_DESCRIPTOR }),
					descriptor,
					directory,
				]);

				return { title, archive };
			};

			it('should give the title', () => {
				const { title, archive } = setup();

				const result = readTitle([archive]);

				expect(result).toEqual(title);
			});
		});

		describe('when the sizes of the entries come after their data', () => {
			const setup = (descriptorLength: DataDescriptorLength, method: number) => {
				const title = 'Title of a streamed archive';
				const h5pJson = buildH5pJson(title);
				const content = method === METHOD_DEFLATED ? deflateRawSync(h5pJson) : h5pJson;
				// The first entry has the signature of a data descriptor in its data.
				const image = Buffer.concat([
					Buffer.alloc(100, 1),
					Buffer.from([0x50, 0x4b, 0x07, 0x08]),
					Buffer.alloc(100, 2),
				]);
				const archive = Buffer.concat([
					buildEntryWithDataDescriptor({ name: 'content/images/image.png', content: image }, descriptorLength),
					buildEntryWithDataDescriptor({ name: 'content/empty/', content: Buffer.alloc(0) }, descriptorLength),
					buildEntryWithDataDescriptor({ name: 'h5p.json', content, method }, descriptorLength),
					directory,
				]);

				return { title, archive };
			};

			it.each<[DataDescriptorLength, number]>([
				[16, METHOD_STORED],
				[16, METHOD_DEFLATED],
				[24, METHOD_STORED],
			])('should give the title for a data descriptor of %i bytes and the method %i', (descriptorLength, method) => {
				const { title, archive } = setup(descriptorLength, method);

				const result = readTitle([archive]);

				expect(result).toEqual(title);
			});

			it('should give the title when each byte is a chunk of its own', () => {
				const { title, archive } = setup(16, METHOD_STORED);
				const chunks = Array.from(archive, (byte) => Buffer.from([byte]));

				const result = readTitle(chunks);

				expect(result).toEqual(title);
			});
		});

		describe('when the title has line breaks, spaces around it and is too long', () => {
			const setup = () => {
				const sourceTitle = `  First\r\nsecond 🙂${'x'.repeat(H5P_TITLE_MAX_LENGTH)} `;
				const expectedTitle = `First second 🙂${'x'.repeat(H5P_TITLE_MAX_LENGTH - 14)}`;
				const archive = buildEntry({ name: 'h5p.json', content: buildH5pJson(sourceTitle) });

				return { expectedTitle, archive };
			};

			it('should give one line with the maximum length', () => {
				const { expectedTitle, archive } = setup();

				const result = readTitle([archive]);

				expect(result).toEqual(expectedTitle);
			});
		});

		describe('when h5p.json starts with a byte order mark', () => {
			const setup = () => {
				const title = 'Title after the mark';
				const content = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), buildH5pJson(title)]);
				const archive = buildEntry({ name: 'h5p.json', content });

				return { title, archive };
			};

			it('should give the title', () => {
				const { title, archive } = setup();

				const result = readTitle([archive]);

				expect(result).toEqual(title);
			});
		});

		describe('when the file has no title that can be read', () => {
			const h5pJson = buildH5pJson('Title');
			// Valid JSON with a title, so only the size limit keeps the title out.
			const largeH5pJson = Buffer.from(
				JSON.stringify({ title: 'Title', pad: 'x'.repeat(H5P_JSON_MAX_SIZE_IN_BYTES) }),
				'utf8'
			);

			it.each<[string, Buffer]>([
				['is empty', Buffer.alloc(0)],
				['is not a ZIP archive', Buffer.from('<html>This is a page with more than thirty bytes</html>')],
				['has no h5p.json', Buffer.concat([buildEntry({ name: 'content.json', content: h5pJson }), directory])],
				['has h5p.json only in a folder', buildEntry({ name: 'content/h5p.json', content: h5pJson })],
				['ends inside h5p.json', buildEntry({ name: 'h5p.json', content: h5pJson }).subarray(0, 45)],
				['has a title that is not a text', buildEntry({ name: 'h5p.json', content: buildH5pJson(42) })],
				['has an empty title', buildEntry({ name: 'h5p.json', content: buildH5pJson('  ') })],
				['has an h5p.json that is not an object', buildEntry({ name: 'h5p.json', content: Buffer.from('null') })],
				['has an h5p.json that is not JSON', buildEntry({ name: 'h5p.json', content: Buffer.from('{"title":') })],
				[
					'has an h5p.json with data that is not compressed data',
					buildEntry({ name: 'h5p.json', content: h5pJson, method: METHOD_DEFLATED }),
				],
				[
					'has a compressed h5p.json with a content above the size limit',
					buildEntry({ name: 'h5p.json', content: deflateRawSync(largeH5pJson), method: METHOD_DEFLATED }),
				],
				['has an h5p.json above the size limit', buildEntry({ name: 'h5p.json', content: largeH5pJson })],
				['has an h5p.json with another compression', buildEntry({ name: 'h5p.json', content: h5pJson, method: 12 })],
				[
					'has an h5p.json without a size in the header and without a data descriptor',
					buildEntry({ name: 'h5p.json', content: h5pJson, flags: FLAG_DATA_DESCRIPTOR, sizeInHeader: 0 }),
				],
				[
					'has an h5p.json with the size in a ZIP64 field',
					buildEntry({ name: 'h5p.json', content: h5pJson, sizeInHeader: 0xffffffff }),
				],
				[
					'has an entry with another compression before h5p.json',
					Buffer.concat([
						buildEntry({ name: 'content.json', content: Buffer.from('{}'), method: 12 }),
						buildEntry({ name: 'h5p.json', content: h5pJson }),
						directory,
					]),
				],
				[
					'has an h5p.json above the size limit that ends with a data descriptor',
					Buffer.concat([buildEntryWithDataDescriptor({ name: 'h5p.json', content: largeH5pJson }), directory]),
				],
			])('should give no title for a file that %s', (_case, file) => {
				const result = readTitle([file]);

				expect(result).toBeUndefined();
			});
		});

		describe('when the library for the ZIP format throws an error', () => {
			const setup = () => {
				const archive = buildEntry({ name: 'h5p.json', content: buildH5pJson('Title') });
				const pushSpy = jest.spyOn(Unzip.prototype, 'push').mockImplementationOnce(() => {
					throw new Error('The data is not valid');
				});

				return { archive, pushSpy };
			};

			it('should give no title and read no more data', () => {
				const { archive, pushSpy } = setup();

				const result = readTitle([archive, archive]);

				expect(result).toBeUndefined();
				expect(pushSpy).toHaveBeenCalledTimes(1);
			});
		});

		describe('when data comes after the title was found', () => {
			const setup = () => {
				const title = 'First title';
				const first = buildEntry({ name: 'h5p.json', content: buildH5pJson(title) });
				const second = buildEntry({ name: 'h5p.json', content: buildH5pJson('Second title') });

				return { title, first, second };
			};

			it('should keep the title', () => {
				const { title, first, second } = setup();

				const result = readTitle([first, second]);

				expect(result).toEqual(title);
			});
		});
	});
});
