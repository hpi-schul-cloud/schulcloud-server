import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { LegacyLogger } from '@infra/logger';
import { AuthorizationService } from '@modules/authorization';
import { BoardContextApiHelperService } from '@modules/board-context';
import { CourseService } from '@modules/course';
import { CourseEntity, CourseGroupEntity } from '@modules/course/repo';
import { RoomService } from '@modules/room';
import { RoomMembershipService } from '@modules/room-membership';
import { User } from '@modules/user/repo';
import { userFactory } from '@modules/user/testing';
import { Test, type TestingModule } from '@nestjs/testing';
import { setupEntities } from '@testing/database';
import { CopyElementType, type CopyStatus, CopyStatusEnum } from '../../copy-helper';
import { BoardNodeRule, type BoardOperation } from '../authorisation/board-node.rule';
import { BOARD_CONFIG_TOKEN, BoardConfig } from '../board.config';
import { BoardNodeFactory } from '../domain';
import { BoardNodeAuthorizableService, BoardNodeService, ColumnBoardService } from '../service';
import { boardNodeAuthorizableFactory, columnBoardFactory, columnFactory } from '../testing';
import { BoardUc } from './board.uc';

describe(BoardUc.name, () => {
	let module: TestingModule;
	let uc: BoardUc;
	let boardNodeService: DeepMocked<BoardNodeService>;
	let columnBoardService: DeepMocked<ColumnBoardService>;
	let boardNodeRule: DeepMocked<BoardNodeRule>;
	let boardNodeAuthorizableService: DeepMocked<BoardNodeAuthorizableService>;
	let authorizationService: DeepMocked<AuthorizationService>;
	let boardContextApiHelperService: DeepMocked<BoardContextApiHelperService>;

	beforeAll(async () => {
		module = await Test.createTestingModule({
			providers: [
				BoardUc,
				{
					provide: AuthorizationService,
					useValue: createMock<AuthorizationService>(),
				},
				{
					provide: BoardNodeService,
					useValue: createMock<BoardNodeService>(),
				},
				{
					provide: ColumnBoardService,
					useValue: createMock<ColumnBoardService>(),
				},
				{
					provide: CourseService,
					useValue: createMock<CourseService>(),
				},
				{
					provide: RoomService,
					useValue: createMock<RoomService>(),
				},
				{
					provide: BoardNodeFactory,
					useValue: createMock<BoardNodeFactory>(),
				},
				{
					provide: RoomMembershipService,
					useValue: createMock<RoomMembershipService>(),
				},
				{
					provide: BoardContextApiHelperService,
					useValue: createMock<BoardContextApiHelperService>(),
				},
				{
					provide: BoardNodeAuthorizableService,
					useValue: createMock<BoardNodeAuthorizableService>(),
				},
				{
					provide: LegacyLogger,
					useValue: createMock<LegacyLogger>(),
				},
				{
					provide: BOARD_CONFIG_TOKEN,
					useValue: {},
				},
				{
					provide: BoardConfig,
					useValue: createMock<BoardConfig>(),
				},
				{
					provide: BoardNodeRule,
					useValue: createMock<BoardNodeRule>(),
				},
			],
		}).compile();

		uc = module.get(BoardUc);
		boardNodeService = module.get(BoardNodeService);
		columnBoardService = module.get(ColumnBoardService);
		boardNodeRule = module.get(BoardNodeRule);
		authorizationService = module.get(AuthorizationService);
		boardNodeAuthorizableService = module.get(BoardNodeAuthorizableService);
		boardContextApiHelperService = module.get(BoardContextApiHelperService);
		await setupEntities([User, CourseEntity, CourseGroupEntity]);
	});

	afterAll(async () => {
		await module.close();
	});

	beforeEach(() => {
		jest.clearAllMocks();
	});

	const setup = () => {
		jest.clearAllMocks();
		const user = userFactory.buildWithId();
		const board = columnBoardFactory.build();
		const boardId = board.id;
		const column = columnFactory.build();

		return { user, board, boardId, column };
	};

	describe('findBoard', () => {
		it('loads only the board skeleton through columns and cards', async () => {
			const { user, board, boardId } = setup();
			const boardAuthorizable = boardNodeAuthorizableFactory.build({ boardNode: board });
			const features = [];
			const allowedOperations = {} as Record<BoardOperation, boolean>;

			boardNodeService.findByClassAndId.mockResolvedValueOnce(board);
			boardNodeAuthorizableService.getBoardAuthorizable.mockResolvedValueOnce(boardAuthorizable);
			authorizationService.getUserWithPermissions.mockResolvedValueOnce(user);
			boardNodeRule.can.mockReturnValueOnce(true);
			boardContextApiHelperService.getFeaturesForBoardNode.mockResolvedValueOnce(features);
			boardNodeRule.listAllowedOperations.mockReturnValueOnce(allowedOperations);

			await expect(uc.findBoard(user.id, boardId)).resolves.toEqual({ board, features, allowedOperations });
			expect(boardNodeService.findByClassAndId).toHaveBeenCalledWith(expect.anything(), boardId, 2);
		});
	});

	describe('copyColumnBoard', () => {
		describe('when something goes wrong', () => {
			it('should throw InternalServerError if copyEntity is not a Column', async () => {
				const { user, board } = setup();
				const column = columnFactory.build({ path: board.id });
				boardNodeService.findByClassAndId.mockResolvedValueOnce(column);

				boardNodeRule.can.mockReturnValueOnce(true);

				const boardAuthorizable = boardNodeAuthorizableFactory.build({ boardNode: column });

				authorizationService.getUserWithPermissions.mockResolvedValueOnce(user);
				boardNodeAuthorizableService.getBoardAuthorizable.mockResolvedValueOnce(boardAuthorizable);

				const copyStatus: CopyStatus = {
					status: CopyStatusEnum.SUCCESS,
					type: CopyElementType.COLUMN,
					elements: [],
					copyEntity: board, // Intentionally incorrect type to trigger the error
				};
				columnBoardService.copyColumn.mockResolvedValueOnce(copyStatus);

				await expect(uc.copyColumn(user.id, column.id, 'school-id')).rejects.toThrow('Copied entity is not a column');
			});
		});
	});

	describe('copyColumn', () => {
		describe('when copy succeeds', () => {
			it('should call swapLinkedIdsInCopy with the copy status', async () => {
				const { user, board } = setup();
				const column = columnFactory.build({ path: board.id });
				const copiedColumn = columnFactory.build();

				boardNodeService.findByClassAndId.mockResolvedValueOnce(column);
				boardNodeRule.can.mockReturnValueOnce(true);
				authorizationService.getUserWithPermissions.mockResolvedValueOnce(user);
				boardNodeAuthorizableService.getBoardAuthorizable.mockResolvedValueOnce(
					boardNodeAuthorizableFactory.build({ boardNode: column })
				);

				const copyStatus: CopyStatus = {
					status: CopyStatusEnum.SUCCESS,
					type: CopyElementType.COLUMN,
					elements: [],
					copyEntity: copiedColumn,
				};
				columnBoardService.copyColumn.mockResolvedValueOnce(copyStatus);
				columnBoardService.updateIdsInLinks.mockResolvedValueOnce(copyStatus);

				await uc.copyColumn(user.id, column.id, 'school-id');

				expect(columnBoardService.updateIdsInLinks).toHaveBeenCalledWith(copyStatus);
			});
		});

		describe('when files could not be copied', () => {
			it('should return the names of the failed files', async () => {
				const { user, board } = setup();
				const column = columnFactory.build({ path: board.id });
				const copiedColumn = columnFactory.build();

				boardNodeService.findByClassAndId.mockResolvedValueOnce(column);
				boardNodeRule.can.mockReturnValueOnce(true);
				authorizationService.getUserWithPermissions.mockResolvedValueOnce(user);
				boardNodeAuthorizableService.getBoardAuthorizable.mockResolvedValueOnce(
					boardNodeAuthorizableFactory.build({ boardNode: column })
				);

				const copyStatus: CopyStatus = {
					status: CopyStatusEnum.PARTIAL,
					type: CopyElementType.COLUMN,
					elements: [{ type: CopyElementType.FILE, status: CopyStatusEnum.FAIL, title: 'video.mp4' }],
					copyEntity: copiedColumn,
				};
				columnBoardService.copyColumn.mockResolvedValueOnce(copyStatus);

				const result = await uc.copyColumn(user.id, column.id, 'school-id');

				expect(result).toEqual({
					copyEntity: copiedColumn,
					status: CopyStatusEnum.PARTIAL,
					failedFileNames: ['video.mp4'],
				});
			});
		});
	});
});
