# 0029 - The worker tries the H5P service for an H5P file

## Status

Accepted (2026-12-15)

Changes [0026](0026-worker-reads-the-title-of-an-h5p-file-from-the-stream.md) and [0021](0021-checkpoints-for-the-elements-of-a-card.md), and adds the H5P service or clammit to the egress policy of [0009](0009-egress-policy-for-the-import-worker.md).

## Context

The board has an H5P element, but the H5P service runs content only with the libraries that are installed there. It installs no library from an uploaded file, so no code of a source comes into it.

Rejected: the worker installs the libraries of a file, a check of the libraries before the upload, and a new endpoint of the H5P service.

## Decision

- For an H5P file, the worker sends the two requests of the H5P editor to the H5P service, with the token of the user: the upload of the file as a stream, and the save of the content for a new H5P element.
- When a request fails or takes too long, the exporter deletes the H5P element and transfers the file as before ([0026](0026-worker-reads-the-title-of-an-h5p-file-from-the-stream.md)). The cause does not matter.
- An H5P file has a size limit and a time limit of its own for the H5P service.
- After the first H5P file that takes too long, the attempt does not try the H5P service again. Thus an H5P service that does not answer cannot use all of the time for the files of the job.
- When the namespace has clammit, the worker sends its requests through clammit, as the proxy of the H5P service does for the uploads of the H5P editor. Clammit scans the uploaded file for viruses.
- Clammit refuses a body of unknown size. Thus the upload has the size that the source names. When the source names no size, the worker reads the file into memory first. The size limit of an H5P file also limits this memory. When the file has a size different from the size that the source names, the upload fails.
- When the board has no H5P elements (`FEATURE_COLUMN_BOARD_H5P_ENABLED`), an H5P file stays a file.
- The open card ([0021](0021-checkpoints-for-the-elements-of-a-card.md)) stores the ID of the H5P element before its content is saved. When the file element of an H5P file is deleted, its H5P element is next to the file element of the next H5P file. A new attempt uses only the stored H5P element of a file, and an H5P element without content.

## Consequences

- The reader can use the H5P content in the board, if the H5P service has the libraries of the file.
- A file that the H5P service refuses is loaded from the source two times.
- When the H5P service is not available, an H5P file stays a file.
- When clammit finds a virus, the H5P file stays a file. The file storage then scans the file also.
- The caption of the source is lost for an H5P file that the H5P service accepts.
- When the worker stops after the save and before the H5P element got the ID of the content, the new attempt saves the content again. The first content stays in the H5P service without an element.
