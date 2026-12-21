# 0018 - The exporter checks what the board of the target permits

## Status

Accepted (2026-11-30)

## Context

Some element types are not available in each target. A video conference element needs switches of the instance, of the school and of the course, and the user needs the right to manage it. The API of the board returns these facts together with a board. They are not available before the board exists.

The first attempt makes the board plan and stores it before it creates the board ([0016](0016-checkpoints-and-board-plan-in-the-import-job.md)). The planner is the only place that writes import notes ([0015](0015-two-models-between-source-and-board.md)), and it does not know the target.

The API of the board does not reject a video conference element in a new card when the video conference is not available.

Rejected alternatives:

- The worker creates the board before it makes the plan. Then a job with a source that is not readable leaves an empty board.
- No check. Then the board gets an element that the user cannot use or must not create.

## Decision

- The board plan does not depend on the target. It contains each element that the board can have in some target.
- The exporter reads the board one time in each attempt, and only if the plan has an element that needs the check. It creates such an element only if the board has the feature and permits the operation to the user. If not, it leaves the element out.
- The exporter writes the import note for such an element, because the result depends on the target. This changes [0015](0015-two-models-between-source-and-board.md): the planner writes the notes for the rules of the board, the exporter writes the notes for the facts of the target.
- The notes of the exporter are stored in the checkpoint of the column, in the same write operation as the checkpoint of the card. Thus a new attempt does not write a note again, and the notes go away together with the checkpoints when the job starts again with a new board.
- The notes of the planner are a part of the stored board plan. The job has no notes of its own: each note is stored with the data that it belongs to.
- The import report contains the notes of the plan, then the notes of the checkpoints.

## Consequences

- A board plan with such an element needs one more request in the attempt that creates the board. A later attempt uses the board that it reads to find out if the board exists.
- The facts of the target can change between two attempts. Each card has the note that fits the elements that the exporter created for it.
- The exporter cannot leave out a card, because the position of a checkpoint links it to the plan. A card without a title that has only such an element stays in the board as an empty card when the element is left out.
- Other content that depends on the target, for example a file that the target does not accept, can use the same way.
