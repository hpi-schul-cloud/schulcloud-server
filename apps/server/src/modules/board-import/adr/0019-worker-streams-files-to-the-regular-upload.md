# 0019 - The worker streams files to the regular upload of the file storage

## Status

Accepted (2026-11-30)

[0021](0021-checkpoints-for-the-elements-of-a-card.md) replaces the consequence for a worker that stops during a card: the new attempt continues the card and transfers only the files that are not complete (2026-12-01).

[0022](0022-limits-for-the-files-of-a-job.md) replaces the decisions about the size limit, the time limit and the errors of a file (2026-12-02). It also replaces these consequences: the board can hold the URL of a file, an expired link does not fail the job, a file that the source does not give does not fail the job, and a refused file can become a link in the board.

[0026](0026-worker-reads-the-title-of-an-h5p-file-from-the-stream.md) lets the worker read the title of an H5P file from the data that goes through the stream (2026-12-07). The worker still keeps no copy of a file.

## Context

A card of a source board can have files. The import must put each file into a file element of the board. The file must belong to the user, and it must go through the permission check and the virus scan of the file storage.

The source gives a URL for each file. For TaskCards, this is a signed link to an object storage on another host than the board, valid for some days.

The file storage has an endpoint that loads a file from a URL (`upload-from-url`). It accepts only images, audio and video. It does not check the URL, it follows redirects, and it passes headers of the caller on. The SVS team advises against it.

Rejected alternatives:

- `upload-from-url` with the token of the user: the file storage would load each URL that a source gives, also an internal address. PDF and office documents would need a change of the endpoint.
- A new internal endpoint of the file storage with an API key and a user ID: a new endpoint that the SVS team must maintain, and the file storage has no permission check for a user ID without a token.
- A message to the file storage through RabbitMQ: its consumer handles one message at a time, so a long download blocks the copy and delete operations of all users.
- The worker stores the file in memory or on a disk before the upload: files can have some gigabytes, and content of users must not stay on the worker.
- No host list for files, only the check that the address is public: the worker would load each public URL that a source gives.

## Decision

- The worker loads the file from the source and sends the content as a stream to the regular upload of the file storage. It does not keep the file in memory or on a disk. It transfers one file at a time.
- The upload uses the token of the user of the job ([0011](0011-worker-creates-a-short-lived-jwt-for-the-user.md)). The file storage does its permission check, its check of the size and its virus scan as for an upload from the browser.
- Each source has a list of file hosts, apart from the list of board hosts. A request for a file goes through the checked client ([0013](0013-checked-requests-to-the-sources.md)) with the same checks, but the host must be a file host of the source. This applies to each redirect target also.
- A request for a file has no headers and no body of the caller. Thus a token that the source gives to a visitor does not go to a file host.
- A file has no size limit in the worker. The time limit of a request applies to the start of the answer and to the time in which no data goes through the stream, not to the full file. The file storage applies its size limit, and the maximum duration of the job ends a transfer that is too long.
- The board plan contains the URL, the name and the type of the file ([0016](0016-checkpoints-and-board-plan-in-the-import-job.md)). It contains no file content.
- The exporter creates the file element together with the card, then transfers the file with the element as its parent, then sets the caption.
- The errors follow [0013](0013-checked-requests-to-the-sources.md): a rejected URL and a file that the source does not give set the job to `failed` at once. A timeout, a network error, a stream that stops and the statuses 408, 429 and 5xx fail the attempt.
- When the file storage refuses a file with a status 4xx other than 401, 403, 408 and 429 (for example, the file is too large), the exporter deletes the file element and adds a note. The import continues without the file.
- The worker does not write the URL or the name of a file to the log. It does not pass on an error that can contain the URL.

## Consequences

- The file storage needs no new endpoint and loads no URL from a source. The address check for files is at one place, in the worker.
- The job holds the signed URL of each file until the job is deleted ([0006](0006-delete-import-jobs-after-30-days.md)). A person who can read the job can load the file while the link is valid.
- A later attempt uses the stored URL. If the link is expired then, the job fails.
- When a source moves its files to another host, the files of that source cannot be imported until the list of file hosts has the new host. The list is a part of the configuration.
- Each new upload loads the file from the source again, because a stream can be read only one time. This applies to a new attempt and to a request that the worker repeats with a new token.
- A card is complete only when all its files are transferred ([0016](0016-checkpoints-and-board-plan-in-the-import-job.md)). When the worker stops during a card, the new attempt creates the card again and transfers its files again.
- A file that the source does not give fails the job. A fallback for such a file is a separate decision.
- A file that the file storage refuses is not in the board. The note tells the user.
- A large file uses the worker and the time of the job. Other jobs wait for a free prefetch slot of the worker ([0007](0007-acknowledge-import-job-after-the-end-status.md)).
