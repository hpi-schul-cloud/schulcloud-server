import { Unzip, type UnzipFile, UnzipPassThrough } from 'fflate';
import { inflateRawSync } from 'node:zlib';

// An H5P file is a ZIP archive. The entry h5p.json at its root holds the metadata of the content.
const H5P_JSON_NAME = 'h5p.json';
// Applies to the entry as the archive stores it and to its content.
export const H5P_JSON_MAX_SIZE_IN_BYTES = 262144;
export const H5P_TITLE_MAX_LENGTH = 255;

const METHOD_STORED = 0;
const METHOD_DEFLATED = 8;
const BYTE_ORDER_MARK = /^\uFEFF/;
const WHITESPACE = /\s+/g;

// Gives the data of a compressed entry as the archive stores it. Thus the data of an entry that is not h5p.json
// costs no work, and the content of h5p.json has a size limit.
class CompressedPassThrough extends UnzipPassThrough {
	public static readonly compression = METHOD_DEFLATED;
}

// Finds the title of an H5P file in the data of the file, in the order of the stream. See ADR 0026.
// It keeps only the entry h5p.json in memory. It never throws: a file that it cannot read has no title.
export class BoardImportH5pTitleReader {
	private readonly unzip: Unzip;

	private isDone = false;

	public title?: string;

	constructor() {
		this.unzip = new Unzip((entry) => this.readEntry(entry));
		this.unzip.register(CompressedPassThrough);
	}

	public push(chunk: Buffer): void {
		if (this.isDone) {
			return;
		}

		try {
			this.unzip.push(chunk);
		} catch {
			this.isDone = true;
		}
	}

	private readEntry(entry: UnzipFile): void {
		const isH5pJson = entry.name === H5P_JSON_NAME && !this.isDone;
		const hasKnownMethod = entry.compression === METHOD_STORED || entry.compression === METHOD_DEFLATED;
		if (!hasKnownMethod || (isH5pJson && (entry.size ?? 0) > H5P_JSON_MAX_SIZE_IN_BYTES)) {
			this.isDone = true;

			return;
		}

		const parts: Uint8Array[] = [];
		let sizeInBytes = 0;
		entry.ondata = (error, data, isFinal): void => {
			if (!isH5pJson || this.isDone) {
				return;
			}
			sizeInBytes += error ? 0 : data.length;
			if (error || sizeInBytes > H5P_JSON_MAX_SIZE_IN_BYTES) {
				this.isDone = true;

				return;
			}
			parts.push(data);
			if (isFinal) {
				this.title = this.parseTitle(Buffer.concat(parts), entry.compression);
				this.isDone = true;
			}
		};
		// The unzip stream keeps the data of an entry that is not started.
		entry.start();
	}

	private parseTitle(data: Buffer, method: number): string | undefined {
		try {
			const content =
				method === METHOD_DEFLATED ? inflateRawSync(data, { maxOutputLength: H5P_JSON_MAX_SIZE_IN_BYTES }) : data;
			const metadata: unknown = JSON.parse(content.toString('utf8').replace(BYTE_ORDER_MARK, ''));
			const sourceTitle =
				typeof metadata === 'object' && metadata !== null && 'title' in metadata ? metadata.title : undefined;
			const singleLine = typeof sourceTitle === 'string' ? sourceTitle.replace(WHITESPACE, ' ').trim() : '';
			// The cut counts code points, so it does not split an emoji. A code point has at most two code units.
			const start = singleLine.slice(0, H5P_TITLE_MAX_LENGTH * 2);
			const shortTitle = Array.from(start).slice(0, H5P_TITLE_MAX_LENGTH).join('').trimEnd();
			const title = shortTitle === '' ? undefined : shortTitle;

			return title;
		} catch {
			return undefined;
		}
	}
}
