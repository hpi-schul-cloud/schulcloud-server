import { Injectable } from '@nestjs/common';
import {
	BOARD_IMPORT_FILE_MAX_SIZE_IN_BYTES,
	type BoardImportFileDefinition,
	type BoardImportSourceDefinition,
} from '../interface';
import { isHostName, SUBDOMAIN_PREFIX } from './board-import-host-name';

// A source module puts its definition here when the app starts. Thus the import knows only the imported sources.
@Injectable()
export class BoardImportSourceRegistryService {
	private readonly definitions = new Map<string, BoardImportSourceDefinition>();

	public registerSource(definition: BoardImportSourceDefinition): void {
		if (this.definitions.has(definition.type)) {
			throw new Error(`The import source "${definition.type}" is registered already`);
		}
		// The check is here, so that no source can register a host list that is not checked.
		const hosts = [...definition.boardHosts, ...definition.fileHosts, ...(definition.importFile?.linkHosts ?? [])];
		const invalidHost = hosts.find((entry) => !this.isHostEntry(entry));
		if (invalidHost !== undefined) {
			throw new Error(`The import source "${definition.type}" has the host "${invalidHost}", which is not valid`);
		}

		// A frozen copy, so that a later change of the source or its config cannot add a host that is not checked.
		const storedDefinition: BoardImportSourceDefinition = Object.freeze({
			type: definition.type,
			boardHosts: Object.freeze([...definition.boardHosts]),
			fileHosts: Object.freeze([...definition.fileHosts]),
			switchKey: definition.switchKey,
			importFile: this.copyImportFile(definition),
		});
		this.definitions.set(definition.type, storedDefinition);
	}

	public findByType(type: string): BoardImportSourceDefinition | undefined {
		const definition = this.definitions.get(type);

		return definition;
	}

	public getAll(): BoardImportSourceDefinition[] {
		const definitions = [...this.definitions.values()];

		return definitions;
	}

	private copyImportFile(definition: BoardImportSourceDefinition): BoardImportFileDefinition | undefined {
		const { importFile } = definition;
		if (!importFile) {
			return undefined;
		}
		if (importFile.maxSizeInBytes > BOARD_IMPORT_FILE_MAX_SIZE_IN_BYTES) {
			throw new Error(`The import source "${definition.type}" accepts a file that is too large for the import API`);
		}

		const copy: BoardImportFileDefinition = Object.freeze({
			maxSizeInBytes: importFile.maxSizeInBytes,
			linkHosts: Object.freeze([...importFile.linkHosts]),
			check: importFile.check.bind(importFile),
		});

		return copy;
	}

	private isHostEntry(entry: string): boolean {
		const host = entry.startsWith(SUBDOMAIN_PREFIX) ? entry.slice(SUBDOMAIN_PREFIX.length) : entry;
		const result = isHostName(host);

		return result;
	}
}
