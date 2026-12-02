# 0022 - A link to the source for a file that is not transferred

## Status

Accepted (2026-12-02)

Changes the errors and the size limit for files in [0019](0019-worker-streams-files-to-the-regular-upload.md) and the refused file in [0021](0021-checkpoints-for-the-elements-of-a-card.md). Keeps the maximum duration of [0008](0008-retry-import-jobs-through-redelivery.md).

## Context

A file that the source did not give failed the job ([0019](0019-worker-streams-files-to-the-regular-upload.md)). A file that the file storage refused was left out. The worker had no size limit and no time limit for a file. Only the maximum duration of the job ended a transfer, and then the job failed.

The maximum duration of a job must stay below the acknowledgement timeout of RabbitMQ ([0008](0008-retry-import-jobs-through-redelivery.md)). Source boards with more than 2 GB of files exist. Such a board does not always fit into the maximum duration.

The board plan holds the address of each file in the source. For TaskCards, this is a signed link that expires.

Rejected alternatives:

- A higher acknowledgement timeout and a longer maximum duration: the queue must be declared again, the delay for the scale-down of the worker must increase ([0010](0010-scale-the-import-worker-with-the-queue-length.md)), and one job keeps a worker for a long time. This stays possible if the load test shows that the time is too short.
- A separate job or message for each file: the import would end before its files are there, and the checkpoints and the status would need a second level.
- A new status for a job that finished with files that are not transferred: a finished job already has its import notes. The status of the job stays `finished`.
- A link without a preview: a user who adds the link in the client gets the preview in the same way ([0017](0017-link-preview-through-the-services-of-the-client.md)).

## Decision

- A file that the worker cannot transfer does not fail the job. The exporter puts a link element at the position of the file element. The link has the address of the file in the source, the name of the file as its title, and the preview of [0017](0017-link-preview-through-the-services-of-the-client.md). The job gets an import note with the reason.
- If the board must not get the address as a link (the protocol is not permitted), the file is left out and the job gets an import note with the reason.
- The worker has a size limit for one file, as a configuration value. It checks the size that the source names in the board, then the size in the answer of the file request, and then counts the data in the stream. It ends a transfer above the limit.
- The worker has a time limit for the transfer of one file. All files of a job share a second time limit that counts from the first start of the job and is shorter than the maximum duration of the job. At a limit, the worker ends the transfer that runs. After the limit of the job, it does not start a transfer. The rest of the maximum duration is for the other content of the board.
- The link replaces the file in these cases: the file is above the size limit, a time limit is reached, the source does not give the file (the address is rejected, too many redirects, a status other than 200), or the file storage refuses the file.
- A temporary error of a transfer still fails the attempt. In the last permitted attempt, the link replaces the file. A 401 of the file storage is not such an error ([0011](0011-worker-creates-a-short-lived-jwt-for-the-user.md)).
- The abort signal of the job ([0008](0008-retry-import-jobs-through-redelivery.md)) ends the request to the source and the upload. An error after that signal never becomes a link.
- The exporter creates the link element and writes it, then stores the import note and the written element in the job, and deletes the file element after that.
- The maximum duration of a job and the acknowledgement timeout of RabbitMQ do not change.

## Consequences

- A board with many or large files comes to an end: the job is `finished`, the files that did not fit are links, and the import notes name them.
- The link to the file works only as long as the source gives the file. A signed link of TaskCards expires after some days. After that, the user cannot get the file through the board. The import note must tell the user to save such a file in time.
- A person who can read the board can load the file through the link while the link is valid. Before, only a person who could read the job had the address ([0019](0019-worker-streams-files-to-the-regular-upload.md)).
- The link can have an address that the worker itself does not request, because the host is not a file host of the source. The server loads the preview of such an address with its own checks ([0017](0017-link-preview-through-the-services-of-the-client.md)).
- A source that names no size and sends a file above the limit uses transfer time until the limit is reached.
- The time limit of the files and the maximum duration of a job are two configuration values. The time limit must stay below the maximum duration. If the rest of the maximum duration is too short for the other content of the board, the job fails as before.
- When the worker stops between the creation of the link element and the storage in the job, the new attempt transfers the file again or creates a second link. The card can then have the link two times. This is the gap of [0016](0016-checkpoints-and-board-plan-in-the-import-job.md).
- When the worker stops between the storage in the job and the deletion of the file element, an empty file element stays in the card, as in [0021](0021-checkpoints-for-the-elements-of-a-card.md).
- A change that fails all transfers for a time, for example a file storage that does not answer, gives links for all files of the jobs that are in their last attempt.
