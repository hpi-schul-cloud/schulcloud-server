import { Injectable } from '@nestjs/common';
import {
	BoardImportFileTooLargeLoggableException,
	BoardImportLinkInvalidLoggableException,
	BoardImportSourceUnknownLoggableException,
} from '../error';
import { type BoardImportSource } from '../type';
import { isHostName, SUBDOMAIN_PREFIX } from './board-import-host-name';
import { BoardImportSourceRegistryService } from './board-import-source-registry.service';

@Injectable()
export class BoardImportSourceService {
	constructor(private readonly boardImportSourceRegistryService: BoardImportSourceRegistryService) {}

	public resolveSource(link: string): BoardImportSource {
		const parsedLink = this.parseLink(link);
		if (!parsedLink) {
			throw new BoardImportLinkInvalidLoggableException();
		}

		const sourceType = this.findSourceType(parsedLink.host);
		if (!sourceType) {
			throw new BoardImportSourceUnknownLoggableException();
		}

		// A request to the source can go to another host of the source. The checked client checks each of these hosts.
		const source: BoardImportSource = { type: sourceType, link: parsedLink.normalizedLink };

		return source;
	}

	// The caller names the source, because a file has no host that identifies it.
	public resolveFileSource(sourceType: string, content: string): BoardImportSource {
		const importFile = this.boardImportSourceRegistryService.findByType(sourceType)?.importFile;
		if (!importFile) {
			throw new BoardImportSourceUnknownLoggableException();
		}

		if (Buffer.byteLength(content, 'utf8') > importFile.maxSizeInBytes) {
			throw new BoardImportFileTooLargeLoggableException(sourceType, importFile.maxSizeInBytes);
		}
		importFile.check(content);

		const source: BoardImportSource = { type: sourceType, content };

		return source;
	}

	// Applies the same rules to the URL of a file. The files of a source can be on other hosts than its boards.
	public isFileLinkOfSource(link: string, sourceType: string): boolean {
		const isFileLinkOfSource = this.findHostEntry(link, sourceType, 'fileHosts') !== undefined;

		return isFileLinkOfSource;
	}

	// Gives the entry of the board hosts or file hosts that the link matches, for example "*.source.example".
	public findHostEntry(link: string, sourceType: string, hostKind: 'boardHosts' | 'fileHosts'): string | undefined {
		const hosts = this.boardImportSourceRegistryService.findByType(sourceType)?.[hostKind] ?? [];
		const parsedLink = this.parseLink(link);
		const entry = parsedLink && hosts.find((hostEntry) => this.isHostInEntry(parsedLink.host, hostEntry));

		return entry;
	}

	// The link of a source that accepts only an export file. The import reads no board from such a link.
	public findFileSourceOfLink(link: string): string | undefined {
		const parsedLink = this.parseLink(link);
		if (!parsedLink) {
			return undefined;
		}

		const definition = this.boardImportSourceRegistryService
			.getAll()
			.find((source) => source.importFile?.linkHosts.some((entry) => this.isHostInEntry(parsedLink.host, entry)));

		return definition?.type;
	}

	public getSwitchKey(sourceType: string): string {
		const definition = this.boardImportSourceRegistryService.findByType(sourceType);
		if (!definition) {
			throw new BoardImportSourceUnknownLoggableException();
		}

		return definition.switchKey;
	}

	private findSourceType(host: string): string | undefined {
		const definition = this.boardImportSourceRegistryService
			.getAll()
			.find((source) => source.boardHosts.some((entry) => this.isHostInEntry(host, entry)));

		return definition?.type;
	}

	private parseLink(link: string): { host: string; normalizedLink: string } | undefined {
		if (!URL.canParse(link)) {
			return undefined;
		}

		// The URL parser makes the host lowercase and converts each numeric form of an IPv4 address to the dotted form.
		const url = new URL(link);
		const host = url.hostname;
		const hasCredentials = url.username !== '' || url.password !== '';

		if (url.protocol !== 'https:' || hasCredentials || url.port !== '' || !isHostName(host)) {
			return undefined;
		}

		const result = { host, normalizedLink: url.href };

		return result;
	}

	private isHostInEntry(host: string, entry: string): boolean {
		if (entry.startsWith(SUBDOMAIN_PREFIX)) {
			const domainSuffix = entry.slice(1);
			const isSubdomain = host.endsWith(domainSuffix);

			return isSubdomain;
		}

		const isSameHost = host === entry;

		return isSameHost;
	}
}
