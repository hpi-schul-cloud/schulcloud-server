# 0023 - The board API sets the first text of a collaborative text editor

## Status

Accepted (2026-12-07)

## Context

A team text of Edumaps is a pad of an Etherpad. The source gives its text as HTML, without a login. The import made an empty collaborative text editor with a link to the source, because the board API could not set the text of an editor. The worker writes only through the REST API, as the user ([0011](0011-worker-creates-a-short-lived-jwt-for-the-user.md)).

## Decision

- The endpoint that updates the content of a board element accepts optional HTML for a collaborative text editor element. The server creates the pad and sets the HTML. If the pad exists, the server answers with a conflict and changes nothing.
- The job stores the address of the HTML, not the text. The exporter loads the HTML as a file of the source ([0019](0019-worker-streams-files-to-the-regular-upload.md), [0022](0022-limits-for-the-files-of-a-job.md)) and sends it to the board API.
- A text that is not transferred does not fail the job. The editor stays empty, with a link to the source and an import note.

Rejected: the worker calls Etherpad directly. It would need the API key of Etherpad, which gives access to all pads, and it would write without a permission check for the user.

## Consequences

- The endpoint does not set the text of a pad that exists. A user who can edit a board can set the first text of an editor, also without the import.
- Etherpad cannot create a pad with a text in one call. A user who opens the editor between the creation of the pad and the text can lose what they type in that time. If the text fails, the server deletes that pad.
- Only the REST API sets the text. The WebSocket API of the board rejects it, because it sends the content of an element to all users of the board.
- If Etherpad does not accept the HTML, the server answers with 422 and deletes the new pad. Then a new call can set the text. If the server cannot delete the pad, the empty pad stays and each new call gets a conflict. The server logs an error, and the pad must be deleted manually.
- Etherpad keeps only the formats that it knows, for example bold text and lists. The authors and the history of the source are lost.
- When the pad exists before the worker sets the text, the text is not transferred. This occurs when a user opens the editor first, or when a new attempt of the job repeats the call. In the second case, the editor usually has the text, and the board also gets the link and the import note. The editor is empty if an empty pad stayed after a failed call.
