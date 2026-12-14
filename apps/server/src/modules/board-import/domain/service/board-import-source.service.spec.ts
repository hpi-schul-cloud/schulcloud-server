import { Test, type TestingModule } from '@nestjs/testing';
import {
	BoardImportFileTooLargeLoggableException,
	BoardImportLinkInvalidLoggableException,
	BoardImportSourceUnknownLoggableException,
} from '../error';
import { type BoardImportSourceDefinition } from '../interface';
import { BoardImportSourceRegistryService } from './board-import-source-registry.service';
import { BoardImportSourceService } from './board-import-source.service';

describe(BoardImportSourceService.name, () => {
	let module: TestingModule;
	let service: BoardImportSourceService;

	const definition: BoardImportSourceDefinition = {
		type: 'test-source',
		boardHosts: ['source.example', '*.source.example', 'source.test', '*.source.test'],
		fileHosts: ['files.storage.example', '*.cdn.example'],
		switchKey: 'TEST_SOURCE_ENABLED',
	};
	const otherDefinition: BoardImportSourceDefinition = {
		type: 'other-source',
		boardHosts: ['other.example'],
		fileHosts: [],
		switchKey: 'OTHER_SOURCE_ENABLED',
	};
	const subdomainDefinition: BoardImportSourceDefinition = {
		type: 'subdomain-source',
		boardHosts: ['*.subdomains.example'],
		fileHosts: [],
		switchKey: 'SUBDOMAIN_SOURCE_ENABLED',
	};
	const overlappingDefinition: BoardImportSourceDefinition = {
		type: 'overlapping-source',
		boardHosts: ['boards.source.example'],
		fileHosts: [],
		switchKey: 'OVERLAPPING_SOURCE_ENABLED',
	};
	const importFile = {
		maxSizeInBytes: 8,
		linkHosts: ['files.example', '*.files.example'],
		check: jest.fn<void, [string]>(),
	};
	const fileDefinition: BoardImportSourceDefinition = {
		type: 'file-source',
		boardHosts: [],
		fileHosts: [],
		switchKey: 'FILE_SOURCE_ENABLED',
		importFile,
	};

	beforeAll(async () => {
		module = await Test.createTestingModule({
			providers: [BoardImportSourceService, BoardImportSourceRegistryService],
		}).compile();

		service = module.get(BoardImportSourceService);
		const registry = module.get(BoardImportSourceRegistryService);
		[definition, otherDefinition, subdomainDefinition, overlappingDefinition, fileDefinition].forEach((source) =>
			registry.registerSource(source)
		);
	});

	afterAll(async () => {
		await module.close();
	});

	afterEach(() => {
		jest.resetAllMocks();
	});

	describe('resolveSource', () => {
		describe('when the link points to a host of a source', () => {
			it.each([
				'https://www.source.example/#/board/793bed21-a8ac-4a26-910e-2c3305ac6c0d?token=0599256f',
				'https://source.example/board/1',
				'https://source.test/#/board/1',
				'https://bra.source.test/#/board/1',
				'https://a.b.source.test/#/board/1',
			])('should return the source with the link "%s"', (link: string) => {
				const result = service.resolveSource(link);

				expect(result).toEqual({ type: definition.type, link });
			});
		});

		describe('when the link to a host of a source is not in the normalized form', () => {
			it.each([
				{ link: 'https://WWW.Source.example/#/board/1', normalizedLink: 'https://www.source.example/#/board/1' },
				{ link: 'https://www.source.example:443/#/board/1', normalizedLink: 'https://www.source.example/#/board/1' },
				{ link: 'https:www.source.example/#/board/1', normalizedLink: 'https://www.source.example/#/board/1' },
				{ link: 'https://source.example\\@evil.example/', normalizedLink: 'https://source.example/@evil.example/' },
				{ link: 'https://source%2eexample/board', normalizedLink: 'https://source.example/board' },
				{ link: 'https://www.sour\nce.example/board', normalizedLink: 'https://www.source.example/board' },
				{ link: 'https://school\u00AD.source.test/', normalizedLink: 'https://school.source.test/' },
			])('should return the normalized link for "$link"', ({ link, normalizedLink }) => {
				const result = service.resolveSource(link);

				expect(result).toEqual({ type: definition.type, link: normalizedLink });
			});
		});

		describe('when the link is not a valid https link to a host name', () => {
			it.each([
				'http://www.source.example/#/board/1',
				'ftp://www.source.example/',
				'file:///etc/passwd',
				'javascript:alert(1)',
				'not a link',
				'',
				'https://',
				'https://user:pw@www.source.example/',
				'https://source.example@evil.example/',
				'https://www.source.example:8443/',
				'https://www.source.example./#/board/1',
				'https://www.source.example\u3002/#/board/1',
				'https://www.source.example\uFF61/#/board/1',
				'https://127.0.0.1/',
				'https://10.0.0.5/',
				'https://169.254.169.254/',
				'https://8.8.8.8/',
				'https://2130706433/',
				'https://0x7f.0.0.1/',
				'https://[::1]/',
				'https://[2001:db8::1]/',
				'https:///path',
				'https://.source.example/',
				'https://x..source.example/',
				'https://-x.source.example/',
				'https://x_y.source.example/',
			])('should throw a link invalid exception for "%s"', (link: string) => {
				expect(() => service.resolveSource(link)).toThrow(BoardImportLinkInvalidLoggableException);
			});
		});

		describe('when the host of the link is not in the list of a source', () => {
			it.each([
				'https://example.com/board',
				'https://www.edumaps.de/84762/371448/x/y',
				'https://padlet.com/user/wall',
				'https://source.example.evil.example/',
				'https://evilsource.example/',
				'https://source.com/',
			])('should throw a source unknown exception for "%s"', (link: string) => {
				expect(() => service.resolveSource(link)).toThrow(BoardImportSourceUnknownLoggableException);
			});
		});

		describe('when the list of a source has only a subdomain pattern', () => {
			it('should not accept the domain itself', () => {
				expect(() => service.resolveSource('https://subdomains.example/')).toThrow(
					BoardImportSourceUnknownLoggableException
				);
			});

			it('should accept a subdomain', () => {
				const link = 'https://school.subdomains.example/';

				const result = service.resolveSource(link);

				expect(result).toEqual({ type: subdomainDefinition.type, link });
			});
		});

		describe('when the link points to a host of the second source', () => {
			it('should return the second source', () => {
				const link = 'https://other.example/board/1';

				const result = service.resolveSource(link);

				expect(result).toEqual({ type: otherDefinition.type, link });
			});
		});
	});

	describe('resolveFileSource', () => {
		describe('when no source with the type is registered', () => {
			it('should throw a source unknown exception', () => {
				expect(() => service.resolveFileSource('removed-source', 'content')).toThrow(
					BoardImportSourceUnknownLoggableException
				);
			});
		});

		describe('when the source has no import file', () => {
			it('should throw a source unknown exception', () => {
				expect(() => service.resolveFileSource(definition.type, 'content')).toThrow(
					BoardImportSourceUnknownLoggableException
				);
			});
		});

		describe('when the content has more bytes than the source permits', () => {
			const setup = () => {
				const asciiContent = 'a'.repeat(importFile.maxSizeInBytes + 1);
				// "ä" has 2 bytes in UTF-8, thus the content has fewer characters than the limit, but more bytes.
				const multiByteContent = 'ä'.repeat(importFile.maxSizeInBytes / 2 + 1);

				return { asciiContent, multiByteContent };
			};

			it('should throw a file too large exception for characters of one byte', () => {
				const { asciiContent } = setup();

				expect(() => service.resolveFileSource(fileDefinition.type, asciiContent)).toThrow(
					BoardImportFileTooLargeLoggableException
				);
			});

			it('should throw a file too large exception for characters of more than one byte', () => {
				const { multiByteContent } = setup();

				expect(() => service.resolveFileSource(fileDefinition.type, multiByteContent)).toThrow(
					BoardImportFileTooLargeLoggableException
				);
			});

			it('should not call the check of the source', () => {
				const { multiByteContent } = setup();

				expect(() => service.resolveFileSource(fileDefinition.type, multiByteContent)).toThrow();

				expect(importFile.check).not.toHaveBeenCalled();
			});
		});

		describe('when the content has as many bytes as the source permits', () => {
			const setup = () => {
				const asciiContent = 'a'.repeat(importFile.maxSizeInBytes);
				const multiByteContent = 'ä'.repeat(importFile.maxSizeInBytes / 2);

				return { asciiContent, multiByteContent };
			};

			it('should return the source for characters of one byte', () => {
				const { asciiContent } = setup();

				const result = service.resolveFileSource(fileDefinition.type, asciiContent);

				expect(result).toEqual({ type: fileDefinition.type, content: asciiContent });
			});

			it('should return the source for characters of more than one byte', () => {
				const { multiByteContent } = setup();

				const result = service.resolveFileSource(fileDefinition.type, multiByteContent);

				expect(result).toEqual({ type: fileDefinition.type, content: multiByteContent });
			});
		});

		describe('when the check of the source throws', () => {
			const setup = () => {
				const content = 'content';
				const error = new Error('not an export');
				importFile.check.mockImplementationOnce(() => {
					throw error;
				});

				return { content, error };
			};

			it('should throw the same error', () => {
				const { content, error } = setup();

				expect(() => service.resolveFileSource(fileDefinition.type, content)).toThrow(error);
			});
		});

		describe('when the source accepts the content', () => {
			const setup = () => {
				const content = 'content';

				return { content };
			};

			it('should call the check of the source with the content', () => {
				const { content } = setup();

				service.resolveFileSource(fileDefinition.type, content);

				expect(importFile.check).toHaveBeenCalledWith(content);
			});

			it('should return the source with the type and the content, and without a link', () => {
				const { content } = setup();

				const result = service.resolveFileSource(fileDefinition.type, content);

				expect(result).toEqual({ type: fileDefinition.type, content });
				expect(result).not.toHaveProperty('link');
			});
		});
	});

	describe('isLinkOfSource', () => {
		describe('when the link is a valid link to a host of the source', () => {
			it.each(['https://www.source.example/graphql', 'https://bra.source.test/api/boards'])(
				'should return true for "%s"',
				(link: string) => {
					const result = service.isLinkOfSource(link, definition.type);

					expect(result).toBe(true);
				}
			);
		});

		describe('when the link is not a valid link to a host of the source', () => {
			it.each([
				'http://www.source.example/graphql',
				'https://evil.example/graphql',
				'https://source.example.evil.example/',
				'https://127.0.0.1/',
				'https://[::1]/',
				'https://169.254.169.254/',
				'https://api-svc/',
				'https://user:pw@www.source.example/',
				'https://www.source.example:8443/',
				'not a link',
			])('should return false for "%s"', (link: string) => {
				const result = service.isLinkOfSource(link, definition.type);

				expect(result).toBe(false);
			});
		});
		describe('when the link is a valid link to a host of another source', () => {
			it('should return false', () => {
				const result = service.isLinkOfSource('https://other.example/graphql', definition.type);

				expect(result).toBe(false);
			});
		});

		describe('when the host is also a host of a source that was registered before', () => {
			it('should return true', () => {
				const result = service.isLinkOfSource('https://boards.source.example/graphql', overlappingDefinition.type);

				expect(result).toBe(true);
			});
		});

		describe('when no source with the type is registered', () => {
			it('should return false', () => {
				const result = service.isLinkOfSource('https://www.source.example/graphql', 'removed-source');

				expect(result).toBe(false);
			});
		});
	});

	describe('isFileLinkOfSource', () => {
		describe('when the link is a valid link to a file host of the source', () => {
			it.each(['https://files.storage.example/attachments/1', 'https://eu.cdn.example/file.pdf?signature=1'])(
				'should return true for "%s"',
				(link: string) => {
					const result = service.isFileLinkOfSource(link, definition.type);

					expect(result).toBe(true);
				}
			);
		});

		describe('when the link is not a valid link to a file host of the source', () => {
			it.each([
				'http://files.storage.example/attachments/1',
				'https://www.source.example/attachments/1',
				'https://files.storage.example.evil.example/',
				'https://127.0.0.1/',
				'https://169.254.169.254/',
				'https://file-storage-svc/',
				'https://user:pw@files.storage.example/',
				'https://files.storage.example:8443/',
				'not a link',
			])('should return false for "%s"', (link: string) => {
				const result = service.isFileLinkOfSource(link, definition.type);

				expect(result).toBe(false);
			});
		});

		describe('when the source has no file hosts', () => {
			it('should return false', () => {
				const result = service.isFileLinkOfSource('https://other.example/file.pdf', otherDefinition.type);

				expect(result).toBe(false);
			});
		});

		describe('when no source with the type is registered', () => {
			it('should return false', () => {
				const result = service.isFileLinkOfSource('https://files.storage.example/attachments/1', 'removed-source');

				expect(result).toBe(false);
			});
		});
	});

	describe('findBoardHostEntry', () => {
		describe('when the link matches a wildcard entry of the board hosts', () => {
			it.each(['https://first.source.example/graphql', 'https://second.source.example/graphql'])(
				'should return the wildcard entry for "%s"',
				(link: string) => {
					const result = service.findBoardHostEntry(link, definition.type);

					expect(result).toEqual('*.source.example');
				}
			);
		});

		describe('when the link matches an exact entry of the board hosts', () => {
			it('should return the exact entry', () => {
				const result = service.findBoardHostEntry('https://source.test/graphql', definition.type);

				expect(result).toEqual('source.test');
			});
		});

		describe('when the link is not a valid link to a host of the source', () => {
			it.each(['http://www.source.example/graphql', 'https://evil.example/graphql', 'not a link'])(
				'should return undefined for "%s"',
				(link: string) => {
					const result = service.findBoardHostEntry(link, definition.type);

					expect(result).toBeUndefined();
				}
			);
		});
	});

	describe('findFileHostEntry', () => {
		describe('when the link matches a wildcard entry of the file hosts', () => {
			it('should return the wildcard entry', () => {
				const result = service.findFileHostEntry('https://eu.cdn.example/file.pdf', definition.type);

				expect(result).toEqual('*.cdn.example');
			});
		});

		describe('when the link is a link to a board host of the source', () => {
			it('should return undefined', () => {
				const result = service.findFileHostEntry('https://www.source.example/attachments/1', definition.type);

				expect(result).toBeUndefined();
			});
		});
	});

	describe('findFileSourceOfLink', () => {
		describe('when the link points to a link host of a source with an import file', () => {
			it.each(['https://files.example/x', 'https://www.files.example/x'])(
				'should return the type of the source for "%s"',
				(link: string) => {
					const result = service.findFileSourceOfLink(link);

					expect(result).toEqual(fileDefinition.type);
				}
			);
		});

		describe('when the link points to a board host of another source', () => {
			it('should return undefined', () => {
				const result = service.findFileSourceOfLink('https://source.example/board/1');

				expect(result).toBeUndefined();
			});
		});

		describe('when the link breaks the rules for a link', () => {
			it.each([
				'http://files.example/x',
				'https://user:secret@files.example/x',
				'https://files.example:8443/x',
				'https://10.0.0.1/x',
				'not a link',
			])('should return undefined for "%s"', (link: string) => {
				const result = service.findFileSourceOfLink(link);

				expect(result).toBeUndefined();
			});
		});
	});

	describe('getSwitchKey', () => {
		describe('when a source with the type is registered', () => {
			it('should return the switch key of the source', () => {
				const result = service.getSwitchKey(otherDefinition.type);

				expect(result).toEqual(otherDefinition.switchKey);
			});
		});

		describe('when no source with the type is registered', () => {
			it('should throw a source unknown exception', () => {
				expect(() => service.getSwitchKey('removed-source')).toThrow(BoardImportSourceUnknownLoggableException);
			});
		});
	});
});
