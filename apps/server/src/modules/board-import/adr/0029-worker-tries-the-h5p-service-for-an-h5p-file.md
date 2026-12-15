# 0029 - The worker tries the H5P service for an H5P file

## Status

Accepted (2026-12-15)

Changes [0026](0026-worker-reads-the-title-of-an-h5p-file-from-the-stream.md): the board gets the H5P content of a source as a file only when the H5P service does not take it. Adds the H5P service to the egress policy of [0009](0009-egress-policy-for-the-import-worker.md).

## Context

The board has an H5P element. Its content is in the H5P service, which runs content only with the libraries that are installed there. A file of a source can need a library or a version that is not installed. The H5P service accepts such a file only from a user who can install libraries, and no user can do that. Thus no JavaScript and no CSS of a file comes into the H5P service.

The H5P editor of the client imports a file in two steps: it uploads the file, and it saves the result as the content of an element. The H5P service checks in the second step that the user can change the element. It answers each error with the same status, so the worker cannot see why a file is refused.

In a sample of files from the sources, the H5P service of a dev system accepted about 9 of 10 files.

Rejected alternatives:

- The worker installs the libraries of a file: code of a source would run in the browser of each reader.
- The worker reads the libraries of a file and asks the H5P service for them before the upload: the worker would have to keep the file or load it two times for each H5P file, not only for a refused one.
- A new endpoint of the H5P service for the import: the two requests of the editor do the same work.
- A message to the H5P service through RabbitMQ: the worker would not know the result when it writes the import note.

## Decision

- For an H5P file, the worker first sends the two requests of the H5P editor to the H5P service, with the token of the user ([0011](0011-worker-creates-a-short-lived-jwt-for-the-user.md)). It loads the file through the checked client ([0013](0013-checked-requests-to-the-sources.md)) and sends it as a stream.
- The exporter creates an H5P element before the file element of the plan. The H5P element is the parent of the content. When the content is saved, the H5P element gets the ID of the content, and the exporter deletes the file element after it stored the written element ([0021](0021-checkpoints-for-the-elements-of-a-card.md)). Such a file gets no import note.
- When a request fails or takes too long, the exporter deletes the H5P element and transfers the file as before ([0019](0019-worker-streams-files-to-the-regular-upload.md), [0026](0026-worker-reads-the-title-of-an-h5p-file-from-the-stream.md)). The cause does not matter. Exceptions are an answer that the token is not valid and the end of the job. They end the attempt.
- An H5P file has a size limit and a time limit of its own for the H5P service. The time counts against the time for the files of the job ([0022](0022-limits-for-the-files-of-a-job.md)).
- A switch in the configuration of the worker turns the import through the H5P service on.
- The egress policy of the worker permits the H5P service in the same namespace.

## Consequences

- The reader of the board can use the H5P content in the board. The share of the files that the H5P service accepts depends on the libraries that are installed there.
- A file that the H5P service refuses is loaded from the source two times.
- When the H5P service is not available, an H5P file stays a file. A later attempt does not change a file that is stored as written.
- An H5P element has no caption. The caption of the source is lost for an H5P file that the H5P service accepts.
- The H5P service keeps an uploaded file in its memory, so the size limit must fit to the memory of the H5P service.
- When the worker stops after the H5P service saved the content and before the H5P element got its ID, the new attempt saves the content again. The first content stays in the H5P service without an element.
- When the worker stops between the storage of the written element and the deletion of the file element, an empty file element stays in the card, as for a refused file ([0021](0021-checkpoints-for-the-elements-of-a-card.md)).
- The worker can reach one more internal service. The check of the host in the code must reject it for a link of a source ([0009](0009-egress-policy-for-the-import-worker.md)).
