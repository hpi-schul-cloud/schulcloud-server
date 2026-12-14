import { type BoardImportSourceCheckResult } from '../../domain';
import { BoardImportSourceCheckBoardResponse, BoardImportSourceCheckResponse } from '../dto';

export class BoardImportSourceCheckResponseMapper {
	public static mapToResponse(result: BoardImportSourceCheckResult): BoardImportSourceCheckResponse {
		const response = new BoardImportSourceCheckResponse();
		response.sourceType = result.sourceType;
		response.status = result.status;
		if (result.board) {
			const board = new BoardImportSourceCheckBoardResponse();
			board.title = result.board.title;
			board.sectionCount = result.board.sectionCount;
			board.cardCount = result.board.cardCount;
			response.board = board;
		}

		return response;
	}
}
