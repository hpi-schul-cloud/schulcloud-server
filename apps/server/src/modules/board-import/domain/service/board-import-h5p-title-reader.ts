import { inflateRawSync } from 'node:zlib';

// An H5P file is a ZIP archive. The entry h5p.json at its root holds the metadata of the content.
const H5P_JSON_NAME = 'h5p.json';
// Applies to the entry as the archive stores it and to its content.
export const H5P_JSON_MAX_SIZE_IN_BYTES = 262144;
export const H5P_TITLE_MAX_LENGTH = 255;

const LOCAL_FILE_HEADER_SIGNATURE = 0x04034b50;
const LOCAL_FILE_HEADER_LENGTH = 30;
const FLAGS_OFFSET = 6;
const METHOD_OFFSET = 8;
const COMPRESSED_SIZE_OFFSET = 18;
const NAME_LENGTH_OFFSET = 26;
const EXTRA_LENGTH_OFFSET = 28;
const FLAG_ENCRYPTED = 0x0001;
// The size of the entry comes after its data, so the header does not name the end of the data.
const FLAG_DATA_DESCRIPTOR = 0x0008;
const METHOD_STORED = 0;
const METHOD_DEFLATED = 8;
// The size is in a ZIP64 field.
const SIZE_IN_EXTRA_FIELD = 0xffffffff;
const BYTE_ORDER_MARK = /^﻿/;
const WHITESPACE = /\s+/g;
const NO_DATA: Buffer = Buffer.alloc(0);

interface H5pJsonEntry {
	method: number;
	sizeInBytes: number;
}

// Finds the title of an H5P file in the data of the file, in the order of the stream. See ADR 0023.
// It reads the headers of the entries before the data, not the directory at the end of the archive. It keeps only
// one header or the entry h5p.json in memory. It never throws: a file that it cannot read has no title.
export class BoardImportH5pTitleReader {
	// The start of a header or of h5p.json that is not complete.
	private pending: Buffer = NO_DATA;

	private bytesToSkip = 0;

	private h5pJson?: H5pJsonEntry;

	private isDone = false;

	public title?: string;

	public push(chunk: Buffer): void {
		if (this.isDone) {
			return;
		}

		const skippedBytes = Math.min(this.bytesToSkip, chunk.length);
		this.bytesToSkip -= skippedBytes;
		if (skippedBytes === chunk.length) {
			return;
		}

		const data = chunk.subarray(skippedBytes);
		this.pending = this.pending.length === 0 ? data : Buffer.concat([this.pending, data]);
		let hasMore = true;
		while (hasMore) {
			hasMore = this.h5pJson === undefined ? this.readHeader() : this.readH5pJson(this.h5pJson);
		}
	}

	// Gives true when the pending data can have the next header or the entry h5p.json.
	private readHeader(): boolean {
		const { pending } = this;
		if (pending.length < LOCAL_FILE_HEADER_LENGTH) {
			return false;
		}
		// After the last entry comes the directory of the archive.
		if (pending.readUInt32LE(0) !== LOCAL_FILE_HEADER_SIGNATURE) {
			return this.finish();
		}

		const flags = pending.readUInt16LE(FLAGS_OFFSET);
		const sizeInBytes = pending.readUInt32LE(COMPRESSED_SIZE_OFFSET);
		const nameEnd = LOCAL_FILE_HEADER_LENGTH + pending.readUInt16LE(NAME_LENGTH_OFFSET);
		const dataStart = nameEnd + pending.readUInt16LE(EXTRA_LENGTH_OFFSET);
		if (pending.length < dataStart) {
			return false;
		}

		const isH5pJson = pending.toString('utf8', LOCAL_FILE_HEADER_LENGTH, nameEnd) === H5P_JSON_NAME;
		const hasDataDescriptor = (flags & FLAG_DATA_DESCRIPTOR) !== 0;
		const hasUnknownSize = (hasDataDescriptor && sizeInBytes === 0) || sizeInBytes === SIZE_IN_EXTRA_FIELD;
		// The data descriptor of another entry has no fixed length, so the next header cannot be found after it.
		if (hasUnknownSize || (hasDataDescriptor && !isH5pJson)) {
			return this.finish();
		}

		if (isH5pJson) {
			if ((flags & FLAG_ENCRYPTED) !== 0 || sizeInBytes > H5P_JSON_MAX_SIZE_IN_BYTES) {
				return this.finish();
			}
			this.h5pJson = { method: pending.readUInt16LE(METHOD_OFFSET), sizeInBytes };
			this.pending = pending.subarray(dataStart);

			return true;
		}

		const dataEnd = dataStart + sizeInBytes;
		if (pending.length <= dataEnd) {
			this.bytesToSkip = dataEnd - pending.length;
			this.pending = NO_DATA;

			return false;
		}
		this.pending = pending.subarray(dataEnd);

		return true;
	}

	private readH5pJson(entry: H5pJsonEntry): boolean {
		if (this.pending.length < entry.sizeInBytes) {
			return false;
		}

		this.title = this.parseTitle(this.pending.subarray(0, entry.sizeInBytes), entry.method);

		return this.finish();
	}

	private finish(): boolean {
		this.isDone = true;
		this.pending = NO_DATA;

		return false;
	}

	private parseTitle(data: Buffer, method: number): string | undefined {
		try {
			const json = this.inflate(data, method);
			const metadata: unknown = json === undefined ? undefined : JSON.parse(json.replace(BYTE_ORDER_MARK, ''));
			const sourceTitle =
				typeof metadata === 'object' && metadata !== null && 'title' in metadata ? metadata.title : undefined;
			const singleLine = typeof sourceTitle === 'string' ? sourceTitle.replace(WHITESPACE, ' ').trim() : '';
			// The cut counts code points, so it does not split an emoji. A code point has at most two code units.
			const start = singleLine.slice(0, H5P_TITLE_MAX_LENGTH * 2);
			const title = Array.from(start).slice(0, H5P_TITLE_MAX_LENGTH).join('').trimEnd();

			return title === '' ? undefined : title;
		} catch {
			return undefined;
		}
	}

	private inflate(data: Buffer, method: number): string | undefined {
		if (method === METHOD_STORED) {
			return data.toString('utf8');
		}
		if (method === METHOD_DEFLATED) {
			const inflated = inflateRawSync(data, { maxOutputLength: H5P_JSON_MAX_SIZE_IN_BYTES });

			return inflated.toString('utf8');
		}

		return undefined;
	}
}
