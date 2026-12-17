# 0026 - The worker reads the title of an H5P file from the stream

## Status

Accepted (2026-12-07)

Adds an exception to [0019](0019-worker-streams-files-to-the-regular-upload.md): the worker reads one small part of the content of an H5P file.

[0029](0029-worker-tries-the-h5p-service-for-an-h5p-file.md) lets the worker try the H5P service first (2026-12-15). This decision applies to an H5P file that the H5P service does not take.

## Context

The board gets the H5P content of a source only as a file. When the source gives no caption, the caption of the file must be the title of the content, which only the entry `h5p.json` of the file names. The worker sends a file as a stream to the file storage and keeps no copy of it ([0019](0019-worker-streams-files-to-the-regular-upload.md)).

Rejected: more requests to the source or to the file storage for the title, and a copy of the file in the worker.

## Decision

While the worker sends an H5P file to the file storage, it reads the data that goes through and keeps only the entry `h5p.json` in memory, with a size limit. The file storage gets the data without a change. The reader cannot fail the transfer.

## Consequences

- An H5P file needs no more requests than another file.
- The exporter, not the planner, writes the import note for an H5P file ([0018](0018-exporter-checks-what-the-target-board-permits.md)). Only the exporter knows if the board got the file or a link, or left out the file.
- When the source gives no caption and the worker finds no title, the caption is the file name. This is also the case when a new attempt finds the complete file in the element ([0021](0021-checkpoints-for-the-elements-of-a-card.md)).
