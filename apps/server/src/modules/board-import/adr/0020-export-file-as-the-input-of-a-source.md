# 0020 - A source can use an export file as its input

## Status

Accepted (2026-11-30)

Adds a second input to [0001](0001-share-link-as-only-access-to-source-boards.md) and a second content of the job to [0005](0005-import-job-in-mongodb.md).

Changed (2026-12-02): the reader can request the link of a file to find the address of the file.

## Context

The import reads a source board through its share link ([0001](0001-share-link-as-only-access-to-source-boards.md)). For Edumaps, the page behind the share link is not a good input, but the user can download an export file of the board. The file contains the content of the board as JSON.

The contract for a source ([0014](0014-one-module-for-each-source.md)) knows only links: the import API finds the source by the host of the link, and the reader requests the board from the source.

Two questions were open. How does the definition of a source say which input it expects? How does the import API select the source when there is no link?

Rejected alternatives:

- The import API detects the source from the content of the file: each source must then recognize its files, and a file that no source recognizes cannot get an exact error message. Two sources with similar files would be ambiguous.
- A separate endpoint for files: the two endpoints would have the same checks, the same answer and the same job.
- An upload as a file (multipart) into the file storage: the import API would need access to the file storage, and the content would have a second place with its own deletion rules.
- The content in the RabbitMQ message: the job is the only place that holds the state of an import ([0005](0005-import-job-in-mongodb.md)).

## Decision

- A source expects a share link or an export file. The definition of a source can contain a part for the export file: the maximum size and a check of the content. A source without this part accepts only links. A source with this part and without board hosts accepts only files.
- The start of an import has the same endpoint for the two inputs. The call contains a link, or the type of the source together with the content of the file as text. The client knows the source, because the user selects the file for a specific source.
- The import API finds the source of a file by the type in the call. It applies the same switches as for a link ([0012](0012-source-switch-in-the-runtime-config.md)).
- The import API checks the content before it creates the job: the size, then the check of the source. The source checks only the fields that the import uses. A file that the source rejects creates no job, and the answer has an error type for each cause.
- The content is stored in the import job. The worker deletes it when it stores the plan of the board, because a later attempt continues with the plan. A job that ends before it has a plan keeps the content until the job is deleted ([0006](0006-delete-import-jobs-after-30-days.md)).
- A read of the job does not load the content. Only the worker gets it, when it starts an attempt.
- The content is confidential, like the share link. It is not written to logs and is not part of an answer of the API.
- The reader of a file source reads the board from the content of the job. It sends no request for the board to the source. When the link of a file can give a page with the address of the file in place of the file, the reader requests the link. The request has the checks of a file request ([0019](0019-worker-streams-files-to-the-regular-upload.md)), but the reader reads only an HTML page, with a size limit and a time limit for the complete page. When the page gives no address of a file that the worker can load, the file is left out with a note.
- The intermediate model ([0015](0015-two-models-between-source-and-board.md)) does not contain the content of the file.

## Consequences

- A source with an export file needs no egress rule and no host list for its boards.
- The import cannot check that the file comes from the source. The check of the source and the sanitization in the planner ([0015](0015-two-models-between-source-and-board.md)) are the protection against content that a user changed.
- The size of the content is limited by the source, by the body limit of the import API and its ingress, and by the maximum size of a MongoDB document. The limit of a source must stay below the other limits.
- A job with content is larger than a job with a link. The status request stays small, because it does not load the content.
- The content can contain personal data. It stays in the instance, and the job keeps it only until the plan exists.
- A client must know the type of each source that accepts a file.
- If a link and a content are in the same call, the import API rejects the call.
