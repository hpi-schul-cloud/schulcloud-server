import { BadRequestException } from '@nestjs/common';
import { type BoardImportInput } from '../../domain';
import { type BoardImportSourceInputBodyParams } from '../dto/board-import-source-input.body.params';

export const getBoardImportInput = (bodyParams: BoardImportSourceInputBodyParams): BoardImportInput => {
	const { link, sourceType, content } = bodyParams;
	if (link !== undefined) {
		if (sourceType !== undefined || content !== undefined) {
			throw new BadRequestException('Give a link or the source type and the content of a file, not both.');
		}

		const linkInput: BoardImportInput = { link };

		return linkInput;
	}
	if (sourceType === undefined || content === undefined) {
		throw new BadRequestException();
	}

	const fileInput: BoardImportInput = { sourceType, content };

	return fileInput;
};
