# 0022 - A link to the source for a file that is not transferred

## Status

Accepted (2026-12-02)

Changes the errors and the limits for files in [0019](0019-worker-streams-files-to-the-regular-upload.md) and the refused file in [0021](0021-checkpoints-for-the-elements-of-a-card.md). Keeps the maximum duration of [0008](0008-retry-import-jobs-through-redelivery.md).

## Context

A file that the source did not give failed the job, and a file that the file storage refused was left out ([0019](0019-worker-streams-files-to-the-regular-upload.md)). A file had no size limit and no time limit in the worker. A board with many or large files failed at the maximum duration of the job, which must stay below the acknowledgement timeout of RabbitMQ ([0008](0008-retry-import-jobs-through-redelivery.md)).

Rejected alternatives:

- A higher acknowledgement timeout and a longer maximum duration: one job keeps a worker for a long time, and the scale-down delay of the worker must increase ([0010](0010-scale-the-import-worker-with-the-queue-length.md)).
- A separate job for each file: the import would end before its files are there.
- A new status for a job with files that are not transferred: the import notes already tell this.

## Decision

- A file that the worker cannot transfer does not fail the job. The exporter puts a link to the file in the source at the position of the file element, and the job gets an import note with the reason.
- The worker has a size limit and a time limit for one file. All files of a job share a time limit that is shorter than the maximum duration of the job.
- The link replaces a file that is above a limit, that the source does not give, or that the file storage refuses. It also replaces a file with a temporary error in the last permitted attempt.
- The maximum duration of a job and the acknowledgement timeout of RabbitMQ do not change.

## Consequences

- A board with many or large files comes to an end: the job is `finished`, and the files that did not fit are links.
- The link works only as long as the source gives the file. A signed link of TaskCards expires. The import note tells the user to save the file in time.
- A person who can read the board can load the file through the link while the link is valid.
- When the worker stops while it replaces a file, the card can have the link two times or keep an empty file element. This is the gap of [0016](0016-checkpoints-and-board-plan-in-the-import-job.md) and [0021](0021-checkpoints-for-the-elements-of-a-card.md).
