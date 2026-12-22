import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { LegacyLogger } from '@infra/logger';
import { ObjectId } from '@mikro-orm/mongodb';
import { Test, type TestingModule } from '@nestjs/testing';
import { FileRecordParentType } from '../interfaces';
import { FilesStorageClientMapper } from '../mapper';
import { copyFilesRequestInfoFactory, fileRequestInfoFactory } from '../testing';
import { FileCopyRetryContext } from './file-copy-retry.context';
import { FilesStorageClientAdapterService } from './files-storage-client.service';
import { FilesStorageProducer } from './files-storage.producer';

describe('FilesStorageClientAdapterService', () => {
	let module: TestingModule;
	let service: FilesStorageClientAdapterService;
	let client: DeepMocked<FilesStorageProducer>;

	beforeAll(async () => {
		module = await Test.createTestingModule({
			providers: [
				FilesStorageClientAdapterService,
				{
					provide: LegacyLogger,
					useValue: createMock<LegacyLogger>(),
				},
				{
					provide: FilesStorageProducer,
					useValue: createMock<FilesStorageProducer>(),
				},
			],
		}).compile();

		service = module.get(FilesStorageClientAdapterService);
		client = module.get(FilesStorageProducer);
	});

	afterAll(async () => {
		await module.close();
	});

	afterEach(() => {
		jest.resetAllMocks();
	});

	describe('copyFilesOfParent inside a file copy retry context', () => {
		const options = { budgetMs: 1000, delayMs: 1, maxAttempts: 3 };

		afterEach(() => {
			jest.restoreAllMocks();
		});

		const setup = () => {
			const param = copyFilesRequestInfoFactory.build({
				userId: new ObjectId().toHexString(),
				source: fileRequestInfoFactory.build(),
				target: fileRequestInfoFactory.build(),
			});
			const sourceId = new ObjectId().toHexString();
			const failedResponse = [{ sourceId, name: 'arbeitsblatt.pdf' }];
			const successResponse = [{ id: new ObjectId().toHexString(), sourceId, name: 'arbeitsblatt.pdf' }];
			client.deleteFilesOfParent.mockResolvedValue([]);

			return { param, failedResponse, successResponse };
		};

		it('should copy only once if all files were copied', async () => {
			const { param, successResponse } = setup();
			client.copyFilesOfParent.mockResolvedValueOnce(successResponse);

			const { result, failedFiles } = await FileCopyRetryContext.run(options, () => service.copyFilesOfParent(param));

			expect(client.copyFilesOfParent).toHaveBeenCalledTimes(1);
			expect(client.deleteFilesOfParent).not.toHaveBeenCalled();
			expect(result[0].id).toEqual(successResponse[0].id);
			expect(failedFiles).toEqual([]);
		});

		it('should delete the files of the target and copy again if a file was not copied', async () => {
			const { param, failedResponse, successResponse } = setup();
			client.copyFilesOfParent.mockResolvedValueOnce(failedResponse).mockResolvedValueOnce(successResponse);

			const { result, failedFiles } = await FileCopyRetryContext.run(options, () => service.copyFilesOfParent(param));

			expect(client.copyFilesOfParent).toHaveBeenCalledTimes(2);
			expect(client.deleteFilesOfParent).toHaveBeenCalledTimes(1);
			expect(client.deleteFilesOfParent).toHaveBeenCalledWith(param.target.parentId);
			expect(result[0].id).toEqual(successResponse[0].id);
			expect(failedFiles).toEqual([]);
		});

		it('should copy again if the copy request failed', async () => {
			const { param, successResponse } = setup();
			client.copyFilesOfParent.mockRejectedValueOnce(new Error('rpc failed')).mockResolvedValueOnce(successResponse);

			const { result, failedFiles } = await FileCopyRetryContext.run(options, () => service.copyFilesOfParent(param));

			expect(client.copyFilesOfParent).toHaveBeenCalledTimes(2);
			expect(result[0].id).toEqual(successResponse[0].id);
			expect(failedFiles).toEqual([]);
		});

		it('should stop after the maximum number of attempts and report the failed file', async () => {
			const { param, failedResponse } = setup();
			client.copyFilesOfParent.mockResolvedValue(failedResponse);

			const { result, failedFiles } = await FileCopyRetryContext.run(options, () => service.copyFilesOfParent(param));

			expect(client.copyFilesOfParent).toHaveBeenCalledTimes(3);
			expect(result[0].id).toBeUndefined();
			expect(failedFiles).toEqual(['arbeitsblatt.pdf']);
		});

		it('should not copy again if the budget is used up', async () => {
			const { param, failedResponse } = setup();
			client.copyFilesOfParent.mockResolvedValue(failedResponse);

			const { failedFiles } = await FileCopyRetryContext.run({ budgetMs: 0, delayMs: 1, maxAttempts: 3 }, () =>
				service.copyFilesOfParent(param)
			);

			expect(client.copyFilesOfParent).toHaveBeenCalledTimes(1);
			expect(failedFiles).toEqual(['arbeitsblatt.pdf']);
		});

		it('should share the budget between several copies', async () => {
			const { param, failedResponse } = setup();
			client.copyFilesOfParent.mockResolvedValue(failedResponse);

			await FileCopyRetryContext.run({ budgetMs: 30, delayMs: 20, maxAttempts: 3 }, async () => {
				await service.copyFilesOfParent(param);
				await service.copyFilesOfParent(param);
			});

			// first copy: 1 attempt + 1 retry that uses up the budget, second copy: 1 attempt
			expect(client.copyFilesOfParent).toHaveBeenCalledTimes(3);
		});

		it('should not copy again if the files of the target could not be deleted', async () => {
			const { param, failedResponse } = setup();
			client.copyFilesOfParent.mockResolvedValue(failedResponse);
			client.deleteFilesOfParent.mockRejectedValueOnce(new Error('rpc failed'));

			const { failedFiles } = await FileCopyRetryContext.run(options, () => service.copyFilesOfParent(param));

			expect(client.copyFilesOfParent).toHaveBeenCalledTimes(1);
			expect(failedFiles).toEqual(['arbeitsblatt.pdf']);
		});

		it('should report the files of the source and throw if the copy request still fails', async () => {
			const { param } = setup();
			const error = new Error('rpc failed');
			client.copyFilesOfParent.mockRejectedValue(error);
			jest.spyOn(service, 'listFilesOfParent').mockResolvedValueOnce([{ name: 'bild.png' }] as never);

			const { failedFiles } = await FileCopyRetryContext.run(options, () =>
				service.copyFilesOfParent(param).catch(() => [])
			);

			expect(client.copyFilesOfParent).toHaveBeenCalledTimes(3);
			expect(failedFiles).toEqual(['bild.png']);
		});

		it('should throw the error of the copy request if it still fails', async () => {
			const { param } = setup();
			const error = new Error('rpc failed');
			client.copyFilesOfParent.mockRejectedValue(error);
			jest.spyOn(service, 'listFilesOfParent').mockRejectedValueOnce(new Error('rpc failed'));

			await expect(FileCopyRetryContext.run(options, () => service.copyFilesOfParent(param))).rejects.toThrow(error);
		});

		it('should copy only once outside of a retry context', async () => {
			const { param, failedResponse } = setup();
			client.copyFilesOfParent.mockResolvedValue(failedResponse);

			await service.copyFilesOfParent(param);

			expect(client.copyFilesOfParent).toHaveBeenCalledTimes(1);
		});
	});

	describe('copyFilesOfParent', () => {
		it('Should call all steps.', async () => {
			const userId = new ObjectId().toHexString();
			const source = fileRequestInfoFactory.build();
			const target = fileRequestInfoFactory.build();

			const param = copyFilesRequestInfoFactory.build({ userId, source, target });

			const spy = jest
				.spyOn(FilesStorageClientMapper, 'mapCopyFileListResponseToCopyFilesDto')
				.mockImplementation(() => []);

			await service.copyFilesOfParent(param);

			expect(client.copyFilesOfParent).toHaveBeenCalledWith(param);

			expect(spy).toHaveBeenCalled();

			spy.mockRestore();
		});

		it('Should call error mapper if throw an error.', async () => {
			const userId = new ObjectId().toHexString();
			const source = fileRequestInfoFactory.build();
			const target = fileRequestInfoFactory.build();

			const param = copyFilesRequestInfoFactory.build({ userId, source, target });

			client.copyFilesOfParent.mockRejectedValue(new Error());

			await expect(service.copyFilesOfParent(param)).rejects.toThrow();
		});
	});

	describe('listFilesOfParent', () => {
		it('Should call all steps.', async () => {
			const parentId = new ObjectId().toHexString();

			const spy = jest
				.spyOn(FilesStorageClientMapper, 'mapfileRecordListResponseToDomainFilesDto')
				.mockImplementation(() => []);

			await service.listFilesOfParent(parentId);

			expect(client.listFilesOfParent).toHaveBeenCalledWith(parentId);
			expect(spy).toHaveBeenCalled();

			spy.mockRestore();
		});

		it('Should call error mapper if throw an error.', async () => {
			const parentId = new ObjectId().toHexString();

			client.listFilesOfParent.mockRejectedValue(new Error());

			await expect(service.listFilesOfParent(parentId)).rejects.toThrow();
		});
	});

	describe('deleteFilesOfParent', () => {
		describe('when files are deleted successfully', () => {
			const setup = () => {
				const parentId = new ObjectId().toHexString();

				const spy = jest
					.spyOn(FilesStorageClientMapper, 'mapfileRecordListResponseToDomainFilesDto')
					.mockImplementation(() => []);

				return { parentId, spy };
			};

			it('Should call all steps.', async () => {
				const { parentId, spy } = setup();

				await service.deleteFilesOfParent(parentId);

				expect(client.deleteFilesOfParent).toHaveBeenCalledWith(parentId);
				expect(spy).toHaveBeenCalled();

				spy.mockRestore();
			});
		});

		describe('when error is thrown', () => {
			const setup = () => {
				const parentId = new ObjectId().toHexString();

				client.deleteFilesOfParent.mockRejectedValue(new Error());

				return { parentId };
			};

			it('Should call error mapper if throw an error.', async () => {
				const { parentId } = setup();

				await expect(service.deleteFilesOfParent(parentId)).rejects.toThrow();
			});
		});
	});

	describe('deleteFiles', () => {
		describe('when files are deleted successfully', () => {
			const setup = () => {
				const recordId = new ObjectId().toHexString();

				const spy = jest
					.spyOn(FilesStorageClientMapper, 'mapfileRecordListResponseToDomainFilesDto')
					.mockImplementation(() => [
						{
							id: recordId,
							name: 'file',
							parentId: 'parentId',
							parentType: FileRecordParentType.BoardNode,
						},
					]);

				return { recordId, spy };
			};

			it('Should call all steps.', async () => {
				const { recordId, spy } = setup();

				await service.deleteFiles([recordId]);

				expect(client.deleteFiles).toHaveBeenCalledWith([recordId]);
				expect(spy).toHaveBeenCalled();

				spy.mockRestore();
			});
		});

		describe('when error is thrown', () => {
			const setup = () => {
				const recordId = new ObjectId().toHexString();

				client.deleteFiles.mockRejectedValue(new Error());

				return { recordId };
			};

			it('Should call error mapper if throw an error.', async () => {
				const { recordId } = setup();

				await expect(service.deleteFiles([recordId])).rejects.toThrow();
			});
		});
	});

	describe('removeCreatorIdFromFileRecords', () => {
		describe('when creator references are removed successfully', () => {
			const setup = () => {
				const creatorId = new ObjectId().toHexString();

				const spy = jest
					.spyOn(FilesStorageClientMapper, 'mapfileRecordListResponseToDomainFilesDto')
					.mockImplementation(() => []);

				return { creatorId, spy };
			};

			it('should call the producer and mapper', async () => {
				const { creatorId, spy } = setup();

				await service.removeCreatorIdFromFileRecords(creatorId);

				expect(client.removeCreatorIdFromFileRecords).toHaveBeenCalledWith(creatorId);
				expect(spy).toHaveBeenCalled();

				spy.mockRestore();
			});
		});

		describe('when error is thrown', () => {
			const setup = () => {
				const creatorId = new ObjectId().toHexString();

				client.removeCreatorIdFromFileRecords.mockRejectedValue(new Error());

				return { creatorId };
			};

			it('should propagate the error', async () => {
				const { creatorId } = setup();

				await expect(service.removeCreatorIdFromFileRecords(creatorId)).rejects.toThrow();
			});
		});
	});
});
