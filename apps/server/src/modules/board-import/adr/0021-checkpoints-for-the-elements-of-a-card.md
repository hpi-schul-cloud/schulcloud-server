# 0021 - Checkpoints for the elements of a card

## Status

Accepted (2026-12-01)

Changes the checkpoint of a card in [0016](0016-checkpoints-and-board-plan-in-the-import-job.md) and the new attempt for files in [0019](0019-worker-streams-files-to-the-regular-upload.md).

The progress of a job counts only the complete cards. Columns and files are not steps of the progress (2026-12-10).

The job also stores the number of written elements after a collaborative text editor that gets a text of the source ([0023](0023-board-api-sets-the-first-text-of-a-collaborative-text-editor.md), 2026-12-09). A second write of this text is refused. A new attempt writes an editor without such a text again.

## Context

A card is complete only when all its files are transferred ([0019](0019-worker-streams-files-to-the-regular-upload.md)). The job stored a checkpoint only for a complete card ([0016](0016-checkpoints-and-board-plan-in-the-import-job.md)). When the worker stopped during a card, the new attempt created the card again and transferred all its files again. The board then had the card two times.

The transfer of the files uses most of the time of a job. Thus a stop during a card with files is the usual case, not a rare one.

The file storage removes the file of an upload that stops. If that removal fails, a file record without content stays for some time. While it exists, the file storage gives a new file with the same name another name.

Rejected alternatives:

- A new attempt reads the source again to get new file addresses: an address in the plan is valid longer than the maximum duration of a job ([0008](0008-retry-import-jobs-through-redelivery.md)). A second read needs rules to link the new content to the stored plan.
- A new attempt compares the card in the board with the plan: see [0016](0016-checkpoints-and-board-plan-in-the-import-job.md).

## Decision

- The job stores a card as the open card of its column when the card and its empty elements exist, before the content is written. The open card has the ID of the card and the IDs of its elements.
- After each file element and each link element of the open card, the job stores how many elements need no more work. When all elements are written, the card gets its checkpoint and is not open anymore.
- A new attempt does not create an open card again. It sets the title and the colour again and continues after the last stored element. It writes a text or a video conference after that element again.
- An element of an open card that continues can have a file of the attempt before. Before the transfer of each file of such a card, the exporter reads the files of the element from the file storage. If a complete file exists, it does not transfer the file again. It deletes a file record without content before the transfer.
- When the file storage refuses a file, the exporter stores the note and the written element first and deletes the element after that.
- The progress of a job counts each file as one step, together with the columns and cards.

## Consequences

- When the worker stops during a card, the board has the card one time, and the files that were complete are not transferred again. The file that was in transfer is transferred again from its start.
- A file cannot exist two times in an element after a stop, also when the worker stops between the upload and the storage in the job. Exception: an older attempt that still runs ([0016](0016-checkpoints-and-board-plan-in-the-import-job.md)) can upload the same file into the same element as the new attempt. The element then has the file two times, the second one with another name.
- When the worker stops between the creation of a card and the storage of the open card, the new attempt creates the card again. This is the gap of [0016](0016-checkpoints-and-board-plan-in-the-import-job.md). The time in which it can occur is now short, because it ends before the files are transferred.
- When the worker stops between the storage of a note for a refused file and the deletion of its element, an empty file element stays in the card.
- An element after the last stored element can be written two times. For a text, a link and a video conference, the content is the same after that. The first link element after the last stored element can then have its preview image two times in the file storage.
- Each card needs one more write operation on the job, and each file element and link element needs one. A new attempt needs one more request to the file storage for each file that is left in an open card.
- A change that the user makes to an open card between two attempts does not stay for all of the card: the new attempt sets the title and the colour again and writes the elements after the last stored element again. For the other parts of the board, the consequence of [0016](0016-checkpoints-and-board-plan-in-the-import-job.md) stays.
- When the user deletes an open card or one of its elements between two attempts, the requests for the card fail, and the job fails when its attempts are used.
