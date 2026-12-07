# 0026 - The worker reads the title of an H5P file from the stream

## Status

Accepted (2026-12-07)

Adds an exception to [0019](0019-worker-streams-files-to-the-regular-upload.md): the worker reads one small part of the content of an H5P file.

## Context

The board gets the H5P content of a source only as a file, with a text before it that tells the reader about the file. The caption of the file must be the title of the content, if the content names one. Thus the user can identify the content.

An H5P file is a ZIP archive. Its entry `h5p.json` holds the title. A source usually gives only the file name. The worker sends a file as a stream to the file storage and keeps no copy of it ([0019](0019-worker-streams-files-to-the-regular-upload.md)). The directory of a ZIP archive is at the end of the file.

Rejected alternatives:

- Requests for parts of the file to the source, to read the directory and then the entry: more requests to each source for each file, and not each file host answers such requests.
- A copy of the file in memory or on a disk of the worker: see [0019](0019-worker-streams-files-to-the-regular-upload.md).
- A request to the file storage for the file after the upload: more requests, and a second way to read a file of the user.
- No title from the file: the caption is then only the file name.

## Decision

- The planner finds an H5P file by the extension of its name or of its address. It does not read the content. It puts the text about the file before the file in the plan.
- While the worker sends an H5P file to the file storage, it reads the data that goes through. It reads the headers that the archive has before each entry, and it keeps only the entry `h5p.json` in memory. When a header does not name the size of its entry, the worker searches the data for the record with the size that ends the entry. This entry has a size limit, for the data in the archive and for its content.
- The file storage gets the data without a change.
- The reader of the archive cannot fail the transfer. When it does not find a title, the caption is the file name. A caption that the source has for the file comes before the two.
- The exporter writes the import note for an H5P file, as for other results that it knows only after the transfer ([0018](0018-exporter-checks-what-the-target-board-permits.md)). When the board does not get the file, the exporter also deletes the text before it.

## Consequences

- An H5P file needs no more requests than another file.
- The title is not found when `h5p.json` is above the size limit, encrypted or not valid, or when the archive names the size of an entry before `h5p.json` only in its directory.
- A new attempt that finds the complete file in the element does not transfer it again ([0021](0021-checkpoints-for-the-elements-of-a-card.md)). Then the caption is the file name.
- An H5P file without the extension in its name and its address is a usual file for the import, without the text and without the title.
- The title comes from a file of the source. The worker cuts it to one line with a maximum length. The board gets it only as the caption of a file element.
- When the worker stops after it stored the note for a file that is not transferred and before it deleted the elements, the text about the file stays in the card ([0021](0021-checkpoints-for-the-elements-of-a-card.md)).
