import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { Logger } from '@infra/logger';
import { ObjectId } from '@mikro-orm/mongodb';
import { Test, type TestingModule } from '@nestjs/testing';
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

	const buildFile = (data = 'data:application/pdf;base64,AAAA'): Base64FileEntity =>
		new Base64FileEntity({ data, filename: 'Privacy Policy', filetype: 'pdf' });

	describe('findLatestDocument', () => {
		describe('when the latest school version has a document', () => {
			const setup = () => {
				const schoolId = new ObjectId().toHexString();
				const version = buildVersion({ schoolId });
				const file = buildFile();
				consentVersionRepo.findLatestBySchool.mockResolvedValueOnce(version);
				base64FileRepo.findFileById.mockResolvedValueOnce(file);

				return { schoolId, version, file };
			};

			it('should return the school document', async () => {
				const { schoolId, version, file } = setup();

				const result = await service.findLatestDocument(ConsentType.PRIVACY, schoolId);

				expect(result).toEqual({
					id: version.id,
					title: version.title,
					publishedAt: version.publishedAt,
					isSchoolDocument: true,
					data: file.data,
				});
				expect(consentVersionRepo.findLatestBySchool).toHaveBeenCalledWith(ConsentType.PRIVACY, schoolId);
				expect(base64FileRepo.findFileById).toHaveBeenCalledWith(version.consentDataId);
			});

			it('should not look up the instance-wide version', async () => {
				const { schoolId } = setup();

				await service.findLatestDocument(ConsentType.PRIVACY, schoolId);

				expect(consentVersionRepo.findLatestInstanceWide).not.toHaveBeenCalled();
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
				expect(base64FileRepo.findFileById).not.toHaveBeenCalled();
			});
		});

		describe('when the school has no version', () => {
			const setup = () => {
				const schoolId = new ObjectId().toHexString();
				const version = buildVersion();
				const file = buildFile();
				consentVersionRepo.findLatestBySchool.mockResolvedValueOnce(null);
				consentVersionRepo.findLatestInstanceWide.mockResolvedValueOnce(version);
				base64FileRepo.findFileById.mockResolvedValueOnce(file);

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
				base64FileRepo.findFileById.mockResolvedValueOnce(buildFile());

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

		describe('when the file of the version is missing', () => {
			const setup = () => {
				const version = buildVersion();
				consentVersionRepo.findLatestInstanceWide.mockResolvedValueOnce(version);
				base64FileRepo.findFileById.mockResolvedValueOnce(null);

				return { version };
			};

			it('should return null', async () => {
				setup();

				const result = await service.findLatestDocument(ConsentType.PRIVACY);

				expect(result).toBeNull();
			});

			it('should log a warning', async () => {
				const { version } = setup();

				await service.findLatestDocument(ConsentType.PRIVACY);

				expect(logger.warning).toHaveBeenCalledWith(expect.any(String), {
					consentVersionId: version.id,
					consentDataId: version.consentDataId,
				});
			});
		});

		describe('when the file of the version is empty', () => {
			const setup = () => {
				consentVersionRepo.findLatestInstanceWide.mockResolvedValueOnce(buildVersion());
				base64FileRepo.findFileById.mockResolvedValueOnce(buildFile(''));
			};

			it('should return null and log a warning', async () => {
				setup();

				const result = await service.findLatestDocument(ConsentType.PRIVACY);

				expect(result).toBeNull();
				expect(logger.warning).toHaveBeenCalledTimes(1);
			});
		});

		describe('when the file is stored as plain base64', () => {
			const setup = () => {
				consentVersionRepo.findLatestInstanceWide.mockResolvedValueOnce(buildVersion());
				base64FileRepo.findFileById.mockResolvedValueOnce(buildFile('AAAA'));
			};

			it('should return it as pdf data url like the legacy download', async () => {
				setup();

				const result = await service.findLatestDocument(ConsentType.PRIVACY);

				expect(result?.data).toEqual('data:application/pdf;base64,AAAA');
			});
		});

		describe('when a document is found', () => {
			const setup = () => {
				consentVersionRepo.findLatestInstanceWide.mockResolvedValueOnce(buildVersion());
				base64FileRepo.findFileById.mockResolvedValueOnce(buildFile());
			};

			it('should not log a warning', async () => {
				setup();

				await service.findLatestDocument(ConsentType.PRIVACY);

				expect(logger.warning).not.toHaveBeenCalled();
			});
		});
	});
});
