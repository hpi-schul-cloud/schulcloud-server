# 0015 - Two models between the source and the board

## Status

Accepted (2026-11-27)

[0016](0016-checkpoints-and-board-plan-in-the-import-job.md) stores the board plan in the import job and gives it a version number (2026-11-27). A later attempt does not read the source again and has no intermediate model. Only the stored import notes are available for the import report.

[0019](0019-worker-streams-files-to-the-regular-upload.md) gives the source type to the exporter (2026-11-30). The exporter uses it only for the check of the file hosts of the source.

[0018](0018-exporter-checks-what-the-target-board-permits.md) lets the exporter write the import notes that depend on the target (2026-11-30).

The planner converts a colour of the source to the nearest card colour and writes no import note for it (2026-12-01). The user sees the converted colour on the board, and a note for almost each card is of no use.

The intermediate model is a superset of the properties of all sources (2026-12-01). A source module maps each property that its source has and that has a neutral meaning, also when the board cannot have it, for example a hidden card or the background of the board. The planner decides for each property if the board gets it, if it is left out with an import note or if it is left out without a note.

A card with a colour of its own gets the card colour of that colour (2026-12-01). The colour of the section is used only for a card without a colour. Before, a colour that is not opaque was mixed with the colour of the section. This also applies to a colour that the source shows only as an accent and not as the fill of the card: it is the colour that the teacher selected for the card.

The board shows each column and card to all readers. When the source hides a section or card, shows it only in a time window or protects it with a password, the planner imports it as all others and writes an import note (2026-12-02). The teacher can then check the content before the board is published.

When the planner converts the HTML of a text element and formats are lost, it writes one import note for the board, not one note for each text (2026-12-01). The text itself always stays.

The planner selects the layout of the board (2026-12-04): single-column for one section, multi-column in all other cases. A source module does not name a layout. It only decides which part of the source becomes a section. The board plan holds the layout, and the exporter creates the board with it. A stored plan without layout is a multi-column board.

The free position of a card and the connections between cards are properties of the intermediate model (2026-12-04). A connection names its two cards by their place in the model, not by an id of the source. The board cannot show the position and the connections. The planner leaves them out and writes one import note for the arrangement and one for the connections.

An element of the type "not supported" can contain the part of its content that is readable as text (2026-12-04). The planner then makes a text element from it and writes a note that the element is simplified. Without this text, or when the text is empty after the conversion, the element is left out as before.

An H5P file of a source stays a file element in the two models (2026-12-07). The planner marks it in the board plan and adds no other element for it. The exporter writes its import note, which tells the user that the content is only a file ([0026](0026-worker-reads-the-title-of-an-h5p-file-from-the-stream.md)).

When a card has a converted colour, the planner writes the import note for lost formats, one time for the board (2026-12-14). This replaces the rule of 2026-12-01 that a converted colour gets no import note. There is still no note for each card.

A source module can use a rule of the worker to select the type of a content (2026-12-15). The worker loads files only with HTTPS. Thus the Edumaps module maps a file or a team text with an HTTP address to a link, not to a file or a collaborative text.

## Context

Each source has its own data format ([0014](0014-one-module-for-each-source.md)). The board of the server has limits and rules: a maximum length of the board title, a fixed set of element types, a fixed set of card colours. Content of a source that does not fit must be shortened, replaced or left out, and the user must learn about it.

With one model between the source and the board, there are two bad options:

- Each source module applies the limits and rules of the board. Then each new source copies them, and a change of a rule changes all source modules.
- The step that creates the board applies them while it sends requests. Then the rules are mixed with requests and retries, and a rule cannot be tested without a board.

## Decision

The import uses two models and one conversion step between them.

- The **intermediate model** describes the content of a source board. Its structure and its types are neutral: they contain no data structure of a source and no limit or rule of the board. A title can have any length, a card can be empty.
- Some values stay as the source gives them. The text of a text element is the HTML of the source, and it is not sanitized. A colour is the colour value of the source. When the source uses a colour value for "no colour", the source module maps that value to no colour. The planner converts the colours to the colours of the board. The planner converts the HTML of a text element to the formats that the text element of the board keeps. The board API sanitizes the HTML again when it stores the element.
- The intermediate model has a version number. Each source module states the version that it builds. A new version is a new type next to the old one, so a source module can stay on an old version, and `board-import` selects the conversion by the version.
- A source module converts its own format to the intermediate model, and does nothing else with the content. It does not decide if the import can create the content: a link or a file of the source is a link or a file in the model, also when the import cannot create it. Only content that the model has no type for becomes an element of the type "not supported", with a kind. The structure rules of a source, for example which part of the source becomes a section, stay in the source module. A source module rejects a board with a structure that it cannot map. Then the job fails at once.
- The **board plan** describes the board that the import creates. It contains only content that the API of the board accepts.
- The **planner** converts the intermediate model to the board plan. It is the only place that applies the limits and rules of the board. For each content that it shortens, replaces or leaves out, it writes an **import note**. A source module writes no import notes.
- The **exporter** creates the board from the board plan. It does not know the intermediate model or a source.
- The intermediate model, the board plan, the planner and the exporter are part of `board-import`.

## Consequences

- A new source needs no change in the planner and the exporter. A new rule of the board needs no change in a source module.
- A new element type needs three changes: a type in the intermediate model, a rule in the planner and a case in the exporter.
- The planner is a function without side effects. Its rules have tests that need no source and no board.
- The intermediate model holds content that the board does not get. Thus it has all data for the import report.
- The board plan has no version number. If the import stores a board plan, the plan needs a version number.
- There are two models to maintain, and each element type exists in the two models.
