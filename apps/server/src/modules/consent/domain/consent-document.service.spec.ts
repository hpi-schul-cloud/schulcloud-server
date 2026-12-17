import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { Logger } from '@infra/logger';
import { ObjectId } from '@mikro-orm/mongodb';
import { Test, type TestingModule } from '@nestjs/testing';
import { NotFoundLoggableException } from '@shared/common/loggable-exception';
import { Base64FileEntity, ConsentVersionEntity, type ConsentVersionEntityProps } from '../entity';
import { Base64FileRepo, ConsentVersionRepo } from '../repo';
import { ConsentDocumentService } from './consent-document.service';
import { ConsentType } from './types';

describe(ConsentDocumentService.name, () => {
	let module: TestingModule;
	let service: ConsentDocumentService;
	let consentVersionRepo: DeepMocked<ConsentVersionRepo>;
	let base64FileRepo: DeepMocked<Base64FileRepo>;
	let logger: DeepMocked<Logger>;

	beforeAll(async () => {
		module = await Test.createTestingModule({
			providers: [
				ConsentDocumentService,
				{ provide: ConsentVersionRepo, useValue: createMock<ConsentVersionRepo>() },
				{ provide: Base64FileRepo, useValue: createMock<Base64FileRepo>() },
				{ provide: Logger, useValue: createMock<Logger>() },
			],
		}).compile();

		service = module.get(ConsentDocumentService);
		consentVersionRepo = module.get(ConsentVersionRepo);
		base64FileRepo = module.get(Base64FileRepo);
		logger = module.get(Logger);
	});

	afterAll(async () => {
		await module.close();
	});

	afterEach(() => {
		jest.resetAllMocks();
	});

	const buildVersion = (props: Partial<ConsentVersionEntityProps> = {}): ConsentVersionEntity => {
		const version = new ConsentVersionEntity({
			consentTypes: [ConsentType.PRIVACY],
			title: 'title',
			publishedAt: new Date('2025-01-01'),
			consentDataId: new ObjectId().toHexString(),
			...props,
		});
		version.id = new ObjectId().toHexString();

		return version;
	};

	const buildFile = (data: string): Base64FileEntity =>
		new Base64FileEntity({ data, filename: 'Privacy Policy', filetype: 'pdf' });

	describe('findLatestDocument', () => {
		describe('when the latest school version has a document', () => {
			const setup = () => {
				const schoolId = new ObjectId().toHexString();
				const version = buildVersion({ schoolId });
				consentVersionRepo.findLatestBySchool.mockResolvedValueOnce(version);
				base64FileRepo.hasData.mockResolvedValueOnce(true);

				return { schoolId, version };
			};

			it('should return the school document', async () => {
				const { schoolId, version } = setup();

				const result = await service.findLatestDocument(ConsentType.PRIVACY, schoolId);

				expect(result).toEqual({
					id: version.id,
					title: version.title,
					publishedAt: version.publishedAt,
					isSchoolDocument: true,
				});
				expect(consentVersionRepo.findLatestBySchool).toHaveBeenCalledWith(ConsentType.PRIVACY, schoolId);
				expect(base64FileRepo.hasData).toHaveBeenCalledWith(version.consentDataId);
			});

			it('should neither look up the instance-wide version nor log a warning', async () => {
				const { schoolId } = setup();

				await service.findLatestDocument(ConsentType.PRIVACY, schoolId);

				expect(consentVersionRepo.findLatestInstanceWide).not.toHaveBeenCalled();
				expect(logger.warning).not.toHaveBeenCalled();
			});
		});

		describe('when the latest school version has no document', () => {
			const setup = () => {
				const schoolId = new ObjectId().toHexString();
				consentVersionRepo.findLatestBySchool.mockResolvedValueOnce(
					buildVersion({ schoolId, consentDataId: undefined })
				);

				return { schoolId };
			};

			it('should return null without falling back to the instance-wide version', async () => {
				const { schoolId } = setup();

				const result = await service.findLatestDocument(ConsentType.PRIVACY, schoolId);

				expect(result).toBeNull();
				expect(consentVersionRepo.findLatestInstanceWide).not.toHaveBeenCalled();
				expect(base64FileRepo.hasData).not.toHaveBeenCalled();
			});
		});

		describe('when the school has no version', () => {
			const setup = () => {
				const schoolId = new ObjectId().toHexString();
				const version = buildVersion();
				consentVersionRepo.findLatestBySchool.mockResolvedValueOnce(null);
				consentVersionRepo.findLatestInstanceWide.mockResolvedValueOnce(version);
				base64FileRepo.hasData.mockResolvedValueOnce(true);

				return { schoolId, version };
			};

			it('should return the instance-wide document', async () => {
				const { schoolId, version } = setup();

				const result = await service.findLatestDocument(ConsentType.PRIVACY, schoolId);

				expect(result).toEqual(expect.objectContaining({ id: version.id, isSchoolDocument: false }));
				expect(consentVersionRepo.findLatestInstanceWide).toHaveBeenCalledWith(ConsentType.PRIVACY);
			});
		});

		describe('when no school id is given', () => {
			const setup = () => {
				const version = buildVersion();
				consentVersionRepo.findLatestInstanceWide.mockResolvedValueOnce(version);
				base64FileRepo.hasData.mockResolvedValueOnce(true);

				return { version };
			};

			it('should only look up the instance-wide version', async () => {
				const { version } = setup();

				const result = await service.findLatestDocument(ConsentType.TERMS_OF_USE);

				expect(result).toEqual(expect.objectContaining({ id: version.id, isSchoolDocument: false }));
				expect(consentVersionRepo.findLatestBySchool).not.toHaveBeenCalled();
				expect(consentVersionRepo.findLatestInstanceWide).toHaveBeenCalledWith(ConsentType.TERMS_OF_USE);
			});
		});

		describe('when the latest instance-wide version has no document', () => {
			const setup = () => {
				consentVersionRepo.findLatestInstanceWide.mockResolvedValueOnce(buildVersion({ consentDataId: undefined }));
			};

			it('should return null', async () => {
				setup();

				const result = await service.findLatestDocument(ConsentType.PRIVACY);

				expect(result).toBeNull();
			});
		});

		describe('when there is no version at all', () => {
			const setup = () => {
				consentVersionRepo.findLatestInstanceWide.mockResolvedValueOnce(null);
			};

			it('should return null', async () => {
				setup();

				const result = await service.findLatestDocument(ConsentType.PRIVACY);

				expect(result).toBeNull();
			});
		});

		describe('when the file of the version is missing or empty', () => {
			const setup = () => {
				const version = buildVersion();
				consentVersionRepo.findLatestInstanceWide.mockResolvedValueOnce(version);
				base64FileRepo.hasData.mockResolvedValueOnce(false);

				return { version };
			};

			it('should return null and log a warning', async () => {
				const { version } = setup();

				const result = await service.findLatestDocument(ConsentType.PRIVACY);

				expect(result).toBeNull();
				expect(logger.warning).toHaveBeenCalledWith(expect.any(String), {
					consentVersionId: version.id,
					consentDataId: version.consentDataId,
				});
			});
		});
	});

	describe('getDocumentFile', () => {
		describe('when the file is stored as data url', () => {
			const setup = () => {
				const version = buildVersion();
				consentVersionRepo.findVersionById.mockResolvedValueOnce(version);
				base64FileRepo.findFileById.mockResolvedValueOnce(
					buildFile(`data:application/pdf;base64,${Buffer.from('%PDF-1.4').toString('base64')}`)
				);

				return { version };
			};

			it('should return the decoded pdf and the title', async () => {
				const { version } = setup();

				const result = await service.getDocumentFile(version.id);

				expect(result).toEqual({ title: 'title', data: Buffer.from('%PDF-1.4') });
				expect(base64FileRepo.findFileById).toHaveBeenCalledWith(version.consentDataId);
			});
		});

		describe('when the file is stored as plain base64', () => {
			const setup = () => {
				const version = buildVersion();
				consentVersionRepo.findVersionById.mockResolvedValueOnce(version);
				base64FileRepo.findFileById.mockResolvedValueOnce(buildFile(Buffer.from('%PDF-1.4').toString('base64')));

				return { version };
			};

			it('should return the decoded pdf like the legacy download', async () => {
				const { version } = setup();

				const result = await service.getDocumentFile(version.id);

				expect(result.data).toEqual(Buffer.from('%PDF-1.4'));
			});
		});

		describe('when the version does not exist', () => {
			const setup = () => {
				consentVersionRepo.findVersionById.mockResolvedValueOnce(null);
			};

			it('should throw a not found exception', async () => {
				setup();

				await expect(service.getDocumentFile(new ObjectId().toHexString())).rejects.toThrow(NotFoundLoggableException);
			});
		});

		describe('when the version has no document', () => {
			const setup = () => {
				const version = buildVersion({ consentDataId: undefined });
				consentVersionRepo.findVersionById.mockResolvedValueOnce(version);

				return { version };
			};

			it('should throw a not found exception', async () => {
				const { version } = setup();

				await expect(service.getDocumentFile(version.id)).rejects.toThrow(NotFoundLoggableException);
				expect(base64FileRepo.findFileById).not.toHaveBeenCalled();
			});
		});

		describe('when the file is missing or empty', () => {
			it.each([null, buildFile(''), buildFile('data:application/pdf;base64,')])(
				'should throw a not found exception',
				async (file) => {
					const version = buildVersion();
					consentVersionRepo.findVersionById.mockResolvedValueOnce(version);
					base64FileRepo.findFileById.mockResolvedValueOnce(file);

					await expect(service.getDocumentFile(version.id)).rejects.toThrow(NotFoundLoggableException);
				}
			);
		});
	});
});
