# 0016 - Checkpoints and the board plan in the import job

## Status

Accepted (2026-11-27)

[0018](0018-exporter-checks-what-the-target-board-permits.md) lets the exporter read the board to check what it permits, and stores the import notes in the plan and in the checkpoints (2026-11-30).

[0021](0021-checkpoints-for-the-elements-of-a-card.md) adds a checkpoint for a card that is not complete (2026-12-01).

## Context

The worker creates a board with many requests to the API of the board: one for each column, card and element. There is no request that creates a full board. When the worker stops during the work, the broker delivers the job again (see [0008](0008-retry-import-jobs-through-redelivery.md)). The new attempt must continue the board and must not create a column or a card again.

A new attempt can find the parts that exist in two ways: it compares the board plan with the board, or it reads from the job what the attempt before created.

- A comparison with the board finds a part by its position. The user can change the board between two attempts, and the source can change. Then the positions do not fit, and the comparison needs rules for each such case.
- The API of the board accepts no key that makes a repeated request safe.

## Decision

- The job stores the board plan (see [0015](0015-two-models-between-source-and-board.md)). The first attempt reads the source, makes the plan and stores it together with the import notes, before it creates the board. A later attempt uses the stored plan. It does not read the source again and does not make a new plan.
- The board plan has a version number. A job with a stored plan of another version fails. The worker does not make a new plan for such a job, because the checkpoints of the job fit only the stored plan.
- The job stores a checkpoint for each column and each card that is complete: the ID that the API of the board returned. A column is complete when it has its title. A card is complete when it has its title and all its elements.
- The exporter creates the columns and cards in the order of the plan. Thus the position of a checkpoint links it to its part of the plan. A new attempt creates only the parts that have no checkpoint.
- The exporter does not compare the board with the plan. It only checks at the start of an attempt that the board of the job exists. If the board does not exist, the job starts again with a new board and without checkpoints.
- The worker stores the board, the plan and the checkpoints only if the job is still running in the attempt of the worker (see [0008](0008-retry-import-jobs-through-redelivery.md)). A worker with an older attempt stops at its next write. Thus two attempts cannot mix their checkpoints.

## Consequences

- When the worker stops between the creation of a column or card and the storage of its checkpoint, the new attempt creates that part again. The board then has the part two times, and the first one can be incomplete. This is accepted. It can occur at most one time for each attempt.
- The same applies to the board: when the worker stops between the creation of the board and the storage of its ID, the new attempt creates a second board. The first board stays empty.
- A change of the source after the first attempt has no effect on the import.
- A change that the user makes to the board during the import stays. If the user deletes a column that has a checkpoint, the requests for the cards of that column fail, and the job fails when its attempts are used.
- The job holds content of the source board: the titles and texts of the plan. This content is deleted together with the job (see [0006](0006-delete-import-jobs-after-30-days.md)). It must not be written to the log.
- Each column and each card needs one more write operation on the job.
- The plan must stay below the document limit of MongoDB (16 MiB). With the default `BOARD_IMPORT_SOURCE_MAX_RESPONSE_SIZE_IN_BYTES` (10 MiB) it does. With a higher value, the storage of the plan can fail, and the job fails when its attempts are used.
- A change of the board plan that a stored plan does not fit needs a new version number. Jobs that are open during the rollout of such a change fail.
