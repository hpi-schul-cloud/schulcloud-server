import { ObjectId } from '@mikro-orm/mongodb';
import { boardImportJobFactory, boardPlanFactory } from '../../testing';
import {
	BOARD_PLAN_VERSION,
	type BoardImportCheckpoint,
	BoardImportJobLogReason,
	BoardImportJobStatus,
	type BoardImportNote,
	BoardImportNoteType,
	type PlannedElement,
	PlannedElementType,
} from '../type';
import { BoardImportJob } from './board-import-job';

describe(BoardImportJob.name, () => {
	const newId = (): string => new ObjectId().toHexString();

	describe('getters', () => {
		describe('when the job is built', () => {
			const setup = () => {
				const job = boardImportJobFactory.build({
					startedAt: new Date(),
					failureReason: BoardImportJobLogReason.MAX_ATTEMPTS,
					plan: boardPlanFactory.build(),
					checkpoints: [{ columnId: new ObjectId().toHexString(), cardIds: [], notes: [] }],
				});
				const props = job.getProps();

				return { job, props };
			};

			it('should return the props of the job', () => {
				const { job, props } = setup();

				const result = {
					id: job.id,
					status: job.status,
					userId: job.userId,
					source: job.source,
					target: job.target,
					expiresAt: job.expiresAt,
					attempts: job.attempts,
					createdAt: job.createdAt,
					startedAt: job.startedAt,
					failureReason: job.failureReason,
					plan: job.plan,
					checkpoints: job.checkpoints,
				};

				expect(result).toEqual(props);
			});
		});
	});

	describe('getDeadline', () => {
		describe('when the job has started', () => {
			const setup = () => {
				const startedAt = new Date('2026-01-01T00:00:00.000Z');
				const now = new Date('2026-01-01T00:10:00.000Z');
				const maxDurationInMs = 25 * 60 * 1000;
				const job = boardImportJobFactory.build({ startedAt });
				const expected = new Date(startedAt.getTime() + maxDurationInMs);

				return { job, now, maxDurationInMs, expected };
			};

			it('should return the first start plus the maximum duration', () => {
				const { job, now, maxDurationInMs, expected } = setup();

				const result = job.getDeadline(maxDurationInMs, now);

				expect(result).toEqual(expected);
			});
		});

		describe('when the job has not started', () => {
			const setup = () => {
				const now = new Date('2026-01-01T00:10:00.000Z');
				const maxDurationInMs = 25 * 60 * 1000;
				const job = boardImportJobFactory.build({ startedAt: undefined });
				const expected = new Date(now.getTime() + maxDurationInMs);

				return { job, now, maxDurationInMs, expected };
			};

			it('should return the given time plus the maximum duration', () => {
				const { job, now, maxDurationInMs, expected } = setup();

				const result = job.getDeadline(maxDurationInMs, now);

				expect(result).toEqual(expected);
			});
		});
	});

	describe('getAllNotes', () => {
		describe('when the job has notes of the plan and notes in its checkpoints', () => {
			const setup = () => {
				const planNote: BoardImportNote = { type: BoardImportNoteType.BOARD_DESCRIPTION_LEFT_OUT };
				const firstNote: BoardImportNote = { type: BoardImportNoteType.ELEMENT_SIMPLIFIED, cardTitle: 'First' };
				const secondNote: BoardImportNote = { type: BoardImportNoteType.ELEMENT_LEFT_OUT, cardTitle: 'Second' };
				const checkpoints: BoardImportCheckpoint[] = [
					{ columnId: newId(), cardIds: [newId()], notes: [firstNote] },
					{ columnId: newId(), cardIds: [newId()], notes: [secondNote] },
				];
				const job = boardImportJobFactory.build({ plan: boardPlanFactory.build({ notes: [planNote] }), checkpoints });
				const expected = [planNote, firstNote, secondNote];

				return { job, expected };
			};

			it('should return the notes of the plan, then the notes of the checkpoints in their order', () => {
				const { job, expected } = setup();

				const result = job.getAllNotes();

				expect(result).toEqual(expected);
			});
		});
	});

	describe('getProgress', () => {
		const plan = boardPlanFactory.build({
			columns: [
				{
					title: 'First',
					cards: [
						{ title: 'Card 1', elements: [] },
						{ title: 'Card 2', elements: [] },
					],
				},
				{ title: 'Second', cards: [{ title: 'Card 3', elements: [] }] },
				{ title: 'Third', cards: [] },
			],
		});

		describe('when the job has no plan', () => {
			const setup = () => {
				const job = boardImportJobFactory.build();

				return { job };
			};

			it('should return no progress', () => {
				const { job } = setup();

				const result = job.getProgress();

				expect(result).toBeUndefined();
			});
		});

		describe('when the job has a plan and no checkpoints', () => {
			const setup = () => {
				const job = boardImportJobFactory.build({ plan });
				const total = 6;

				return { job, total };
			};

			it('should count the columns and the cards of the plan as total', () => {
				const { job, total } = setup();

				const result = job.getProgress();

				expect(result).toEqual({ total, imported: 0 });
			});
		});

		describe('when the job has checkpoints', () => {
			const setup = () => {
				const checkpoints: BoardImportCheckpoint[] = [
					{ columnId: newId(), cardIds: [newId(), newId()], notes: [] },
					{ columnId: newId(), cardIds: [], notes: [] },
				];
				const job = boardImportJobFactory.build({ plan, checkpoints });
				const total = 6;
				const imported = 4;

				return { job, total, imported };
			};

			it('should count the created columns and cards as imported', () => {
				const { job, total, imported } = setup();

				const result = job.getProgress();

				expect(result).toEqual({ total, imported });
			});
		});

		describe('when the plan has files', () => {
			const file: PlannedElement = { type: PlannedElementType.FILE, url: 'https://files.example/1', name: 'file.pdf' };
			const text: PlannedElement = { type: PlannedElementType.TEXT, html: '<p>Text</p>' };
			const planWithFiles = boardPlanFactory.build({
				columns: [
					{
						title: 'Column',
						cards: [
							{ title: 'Closed card', elements: [file, text, file] },
							{ title: 'Open card', elements: [file, text, file, file] },
							{ title: 'Next card', elements: [file] },
						],
					},
				],
			});
			describe('when the job has no checkpoints', () => {
				const setup = () => {
					const job = boardImportJobFactory.build({ plan: planWithFiles });
					// 1 column, 3 cards and 6 files.
					const total = 10;

					return { job, total };
				};

				it('should count the files of the plan in the total', () => {
					const { job, total } = setup();

					const result = job.getProgress();

					expect(result).toEqual({ total, imported: 0 });
				});
			});

			describe('when the job has a closed card and an open card', () => {
				const setup = () => {
					const openCard = { cardId: newId(), elementIds: [newId(), newId(), newId(), newId()], writtenElements: 3 };
					const checkpoints: BoardImportCheckpoint[] = [{ columnId: newId(), cardIds: [newId()], notes: [], openCard }];
					const job = boardImportJobFactory.build({ plan: planWithFiles, checkpoints });
					const total = 10;
					// The column, the closed card with its 2 files, and the 2 files in the written elements of the open card.
					const imported = 6;

					return { job, total, imported };
				};

				it('should count the files of the closed card and the written files of the open card as imported', () => {
					const { job, total, imported } = setup();

					const result = job.getProgress();

					expect(result).toEqual({ total, imported });
				});
			});
		});

		describe('when the plan of the job has another version', () => {
			const setup = () => {
				const job = boardImportJobFactory.build({ plan: { ...plan, version: BOARD_PLAN_VERSION + 1 } });

				return { job };
			};

			it('should return no progress', () => {
				const { job } = setup();

				const result = job.getProgress();

				expect(result).toBeUndefined();
			});
		});
	});

	describe('hasAttemptsLeft', () => {
		describe.each([
			[2, true],
			[3, false],
		])('when the job has %s of 3 permitted attempts', (attempts, expected) => {
			const setup = () => {
				const job = boardImportJobFactory.build({ attempts });
				const maxAttempts = 3;

				return { job, maxAttempts };
			};

			it(`should return ${String(expected)}`, () => {
				const { job, maxAttempts } = setup();

				const result = job.hasAttemptsLeft(maxAttempts);

				expect(result).toBe(expected);
			});
		});
	});

	describe('isClosed', () => {
		describe.each([
			[BoardImportJobStatus.WAITING, false],
			[BoardImportJobStatus.RUNNING, false],
			[BoardImportJobStatus.FINISHED, true],
			[BoardImportJobStatus.FAILED, true],
		])('when the status is %s', (status, expected) => {
			const setup = () => {
				const job = boardImportJobFactory.build({ status });

				return { job };
			};

			it(`should return ${String(expected)}`, () => {
				const { job } = setup();

				const result = job.isClosed();

				expect(result).toEqual(expected);
			});
		});
	});
});
