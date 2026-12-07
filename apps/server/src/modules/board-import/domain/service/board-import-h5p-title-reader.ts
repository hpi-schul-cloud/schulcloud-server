import { inflateRawSync } from 'node:zlib';

// An H5P file is a ZIP archive. The entry h5p.json at its root holds the metadata of the content.
const H5P_JSON_NAME = 'h5p.json';
// Applies to the entry as the archive stores it and to its content.
export const H5P_JSON_MAX_SIZE_IN_BYTES = 262144;
export const H5P_TITLE_MAX_LENGTH = 255;

const LOCAL_FILE_HEADER_SIGNATURE = 0x04034b50;
const DIRECTORY_SIGNATURE = 0x02014b50;
// The bytes of the signature 0x08074b50, in the order of the file.
const DATA_DESCRIPTOR_SIGNATURE = Buffer.from([0x50, 0x4b, 0x07, 0x08]);
const DATA_DESCRIPTOR_SIZE_OFFSET = 8;
// The sizes in a data descriptor have 4 bytes each, or 8 bytes each in the ZIP64 format.
const DATA_DESCRIPTOR_LENGTHS = [16, 24];
const SIGNATURE_LENGTH = 4;
const LOCAL_FILE_HEADER_LENGTH = 30;
const FLAGS_OFFSET = 6;
const METHOD_OFFSET = 8;
const COMPRESSED_SIZE_OFFSET = 18;
const NAME_LENGTH_OFFSET = 26;
const EXTRA_LENGTH_OFFSET = 28;
const FLAG_ENCRYPTED = 0x0001;
// A data descriptor with the size of the entry comes after its data. The header then names the size or zero.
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
	// Without a size, the data ends at the data descriptor.
	sizeInBytes?: number;
}

// Finds the title of an H5P file in the data of the file, in the order of the stream. See ADR 0026.
// It reads the headers of the entries before the data, not the directory at the end of the archive. When a header
// does not name the size of its entry, it searches the data descriptor that ends the entry. It keeps only one header
// or the entry h5p.json in memory. It never throws: a file that it cannot read has no title.
export class BoardImportH5pTitleReader {
	// The start of a header or of h5p.json that is not complete.
	private pending: Buffer = NO_DATA;

	private bytesToSkip = 0;

	private h5pJson?: H5pJsonEntry;

	// The data of an entry without a size in its header is searched for the data descriptor of the entry.
	private isInDataWithoutSize = false;

	// The number of bytes of that data that are not in the pending data any more.
	private droppedBytes = 0;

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
			hasMore = this.readNext();
		}
	}

	// Gives true when the pending data can have the next part of the archive.
	private readNext(): boolean {
		if (this.isInDataWithoutSize) {
			return this.readDataWithoutSize();
		}
		if (this.h5pJson?.sizeInBytes !== undefined) {
			return this.readH5pJson(this.h5pJson.method, this.h5pJson.sizeInBytes);
		}

		return this.readHeader();
	}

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
		const hasSize = !(hasDataDescriptor && sizeInBytes === 0);
		if (sizeInBytes === SIZE_IN_EXTRA_FIELD || (isH5pJson && (flags & FLAG_ENCRYPTED) !== 0)) {
			return this.finish();
		}

		if (isH5pJson && hasSize) {
			if (sizeInBytes > H5P_JSON_MAX_SIZE_IN_BYTES) {
				return this.finish();
			}
			this.h5pJson = { method: pending.readUInt16LE(METHOD_OFFSET), sizeInBytes };
			this.pending = pending.subarray(dataStart);

			return true;
		}

		if (hasDataDescriptor) {
			this.h5pJson = isH5pJson ? { method: pending.readUInt16LE(METHOD_OFFSET) } : undefined;
			this.isInDataWithoutSize = true;
			this.droppedBytes = 0;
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

	private readH5pJson(method: number, sizeInBytes: number): boolean {
		if (this.pending.length < sizeInBytes) {
			return false;
		}

		this.title = this.parseTitle(this.pending.subarray(0, sizeInBytes), method);

		return this.finish();
	}

	// Searches the data descriptor that ends the data of the entry. The data of h5p.json stays in memory up to the
	// limit. The data of another entry is dropped.
	private readDataWithoutSize(): boolean {
		const { pending, h5pJson } = this;
		let start = pending.indexOf(DATA_DESCRIPTOR_SIGNATURE);
		while (start !== -1) {
			const descriptorLength = this.findDataDescriptorLength(start);
			if (descriptorLength === undefined) {
				break;
			}
			if (descriptorLength > 0) {
				if (h5pJson !== undefined) {
					this.title = this.parseTitle(pending.subarray(0, start), h5pJson.method);

					return this.finish();
				}
				this.isInDataWithoutSize = false;
				this.pending = pending.subarray(start + descriptorLength);

				return true;
			}
			start = pending.indexOf(DATA_DESCRIPTOR_SIGNATURE, start + 1);
		}

		if (h5pJson !== undefined) {
			return pending.length > H5P_JSON_MAX_SIZE_IN_BYTES ? this.finish() : false;
		}
		// The data from a possible data descriptor on can be complete with the next chunk.
		const keepFrom = start === -1 ? Math.max(pending.length - SIGNATURE_LENGTH + 1, 0) : start;
		this.droppedBytes += keepFrom;
		this.pending = pending.subarray(keepFrom);

		return false;
	}

	// Gives the length of the data descriptor that starts at this place. Gives 0 when the bytes are a part of the
	// data, and undefined when the pending data is too short to tell. A data descriptor names the size of the data
	// before it, and the next entry or the directory of the archive comes after it.
	private findDataDescriptorLength(start: number): number | undefined {
		const { pending } = this;
		const sizeOffset = start + DATA_DESCRIPTOR_SIZE_OFFSET;
		if (pending.length < sizeOffset + SIGNATURE_LENGTH) {
			return undefined;
		}
		if (pending.readUInt32LE(sizeOffset) !== this.droppedBytes + start) {
			return 0;
		}

		for (const length of DATA_DESCRIPTOR_LENGTHS) {
			if (pending.length < start + length + SIGNATURE_LENGTH) {
				return undefined;
			}
			const nextSignature = pending.readUInt32LE(start + length);
			if (nextSignature === LOCAL_FILE_HEADER_SIGNATURE || nextSignature === DIRECTORY_SIGNATURE) {
				return length;
			}
		}

		return 0;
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
