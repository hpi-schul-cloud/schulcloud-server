import { LegacyLogger } from '@infra/logger';
import { Injectable } from '@nestjs/common';
import { EntityId } from '@shared/domain/types';
import { CopyFileDto, FileDto } from '../dto';
import { CopyFilesRequestInfo } from '../interfaces/copy-file-request-info';
import { FilesStorageClientMapper } from '../mapper';
import { FileCopyRetryContext } from './file-copy-retry.context';
import { FilesStorageProducer } from './files-storage.producer';

@Injectable()
export class FilesStorageClientAdapterService {
	constructor(
		private logger: LegacyLogger,
		private readonly fileStorageMQProducer: FilesStorageProducer
	) {
		this.logger.setContext(FilesStorageClientAdapterService.name);
	}

	public async copyFilesOfParent(param: CopyFilesRequestInfo): Promise<CopyFileDto[]> {
		if (!FileCopyRetryContext.isActive()) {
			const fileInfos = await this.copyFilesOfParentOnce(param);

			return fileInfos;
		}

		const fileInfos = await this.copyFilesOfParentWithRetry(param);

		return fileInfos;
	}

	private async copyFilesOfParentOnce(param: CopyFilesRequestInfo): Promise<CopyFileDto[]> {
		const response = await this.fileStorageMQProducer.copyFilesOfParent(param);
		const fileInfos = FilesStorageClientMapper.mapCopyFileListResponseToCopyFilesDto(response);

		return fileInfos;
	}

	/**
	 * Copies the files and tries again while a file could not be copied.
	 * Before each further attempt the files of the target parent are deleted, so that no file is copied twice.
	 */
	private async copyFilesOfParentWithRetry(param: CopyFilesRequestInfo): Promise<CopyFileDto[]> {
		const maxAttempts = FileCopyRetryContext.getOptions()?.maxAttempts ?? 1;
		let outcome = await this.tryCopyFilesOfParent(param);

		for (let attempt = 1; attempt < maxAttempts && this.hasFailed(outcome); attempt++) {
			if (!FileCopyRetryContext.hasBudgetForRetry()) {
				break;
			}

			const startedAt = Date.now();

			await this.wait(FileCopyRetryContext.getOptions()?.delayMs ?? 0);

			const isTargetCleaned = await this.tryDeleteFilesOfParent(param.target.parentId);
			if (isTargetCleaned) {
				outcome = await this.tryCopyFilesOfParent(param);
			}
			FileCopyRetryContext.consumeBudget(Date.now() - startedAt);

			if (!isTargetCleaned) {
				break;
			}
		}

		if (outcome.fileInfos === undefined) {
			const names = await this.tryListFileNamesOfParent(param.source.parentId);
			FileCopyRetryContext.recordFailedFiles(names);

			throw outcome.error;
		}

		const failedNames = outcome.fileInfos.filter((fileInfo) => !fileInfo.id).map((fileInfo) => fileInfo.name);
		FileCopyRetryContext.recordFailedFiles(failedNames);

		return outcome.fileInfos;
	}

	private hasFailed(outcome: { fileInfos?: CopyFileDto[] }): boolean {
		const hasFailed = outcome.fileInfos === undefined || outcome.fileInfos.some((fileInfo) => !fileInfo.id);

		return hasFailed;
	}

	private async tryCopyFilesOfParent(
		param: CopyFilesRequestInfo
	): Promise<{ fileInfos?: CopyFileDto[]; error?: unknown }> {
		try {
			const fileInfos = await this.copyFilesOfParentOnce(param);

			return { fileInfos };
		} catch (error: unknown) {
			return { error };
		}
	}

	private async tryDeleteFilesOfParent(parentId: EntityId): Promise<boolean> {
		try {
			await this.fileStorageMQProducer.deleteFilesOfParent(parentId);

			return true;
		} catch {
			this.logger.warn(`Could not delete the files of parent ${parentId} before copying them again.`);

			return false;
		}
	}

	private async tryListFileNamesOfParent(parentId: EntityId): Promise<string[]> {
		try {
			const files = await this.listFilesOfParent(parentId);

			return files.map((file) => file.name);
		} catch {
			return [];
		}
	}

	private async wait(ms: number): Promise<void> {
		await new Promise((resolve) => {
			setTimeout(resolve, ms);
		});
	}

	public async listFilesOfParent(parentId: EntityId): Promise<FileDto[]> {
		const response = await this.fileStorageMQProducer.listFilesOfParent(parentId);

		const fileInfos = FilesStorageClientMapper.mapfileRecordListResponseToDomainFilesDto(response);

		return fileInfos;
	}

	public async deleteFilesOfParent(parentId: EntityId): Promise<FileDto[]> {
		const response = await this.fileStorageMQProducer.deleteFilesOfParent(parentId);

		const fileInfos = FilesStorageClientMapper.mapfileRecordListResponseToDomainFilesDto(response);

		return fileInfos;
	}

	public async deleteFiles(fileRecordIds: EntityId[]): Promise<FileDto[]> {
		const response = await this.fileStorageMQProducer.deleteFiles(fileRecordIds);

		const fileInfos = FilesStorageClientMapper.mapfileRecordListResponseToDomainFilesDto(response);

		return fileInfos;
	}

	public async removeCreatorIdFromFileRecords(creatorId: EntityId): Promise<FileDto[]> {
		const response = await this.fileStorageMQProducer.removeCreatorIdFromFileRecords(creatorId);
		const fileInfos = FilesStorageClientMapper.mapfileRecordListResponseToDomainFilesDto(response);

		return fileInfos;
	}
}
