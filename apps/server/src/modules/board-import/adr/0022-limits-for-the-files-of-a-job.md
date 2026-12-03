# 0022 - Limits for the files of a job

## Status

Accepted (2026-12-02)

Replaces the size limit, the time limit and the errors of a file in [0019](0019-worker-streams-files-to-the-regular-upload.md).

## Context

A file had no size limit and no time limit in the worker, and a file that the source did not give failed the job ([0019](0019-worker-streams-files-to-the-regular-upload.md)). A board with many or large files failed at the maximum duration of the job, which must stay below the acknowledgement timeout of RabbitMQ ([0008](0008-retry-import-jobs-through-redelivery.md)).

Rejected alternatives:

- A higher acknowledgement timeout and a longer maximum duration: one job keeps a worker for a long time, and the scale-down delay of the worker must increase ([0010](0010-scale-the-import-worker-with-the-queue-length.md)).
- A separate job for each file: the import would end before its files are there.

## Decision

- The maximum duration of a job and the acknowledgement timeout of RabbitMQ do not change.
- The worker has a size limit and a time limit for one file. All files of a job share a time limit that is shorter than the maximum duration of the job.
- A file above a limit, a file that the source does not give and a file that the file storage refuses do not fail the job. The same applies to a file with a temporary error in the last permitted attempt. The import continues without the file.
- The functional concept defines what the board gets in place of such a file.

## Consequences

- A board with many or large files comes to an end. The job is `finished`, and its import notes name the section and the card of each file that is not transferred.
- When the board gets a link to the file in the source, each reader of the board can load the file, as with a transferred file. A signed link (TaskCards) expires after some days. Then the board keeps a broken link, and the import note tells the user to save the file in time.
- A longer import needs a higher timeout in the broker, as before ([0008](0008-retry-import-jobs-through-redelivery.md)).
