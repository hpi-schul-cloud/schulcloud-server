# 0028 - The import API reads the source for a check

## Status

Accepted (2026-12-14)

Changes the rule "Only the worker reads the source" of [0004](0004-egress-policy-for-the-import-api.md).

## Context

A user learns of a wrong link only after the start of an import. The link can point to a board that does not exist, or to a share that has ended. A check before the start shows this early.

Only the worker reads sources ([0004](0004-egress-policy-for-the-import-api.md), [0013](0013-checked-requests-to-the-sources.md)). The worker scales from zero and has one job at a time ([0010](0010-scale-the-import-worker-with-the-queue-length.md)). Thus it cannot answer a check quickly.

Rejected alternatives:

- The worker does the check through RabbitMQ: a cold start of the worker delays the answer, and a check waits behind a running import.
- A third deployment only for checks: this is a new deployment for a small function.
- The check keeps the board for the import: the content is stored without a job, and the import state has a second place (see [0005](0005-import-job-in-mongodb.md)).

## Decision

- The import API reads the source for a check. It uses the readers of the source modules and the checked client ([0013](0013-checked-requests-to-the-sources.md)). All rules of 0013 apply to the import API also.
- The egress policy of the import API permits port 443 to public addresses. The excluded address ranges are the same as for the worker ([0009](0009-egress-policy-for-the-import-worker.md)).
- The check creates no job and stores nothing.
- The answer has the source type, a status, the title of the board, and the number of sections and the number of cards from the board plan.
- A check has a time limit.
- Each user has a maximum number of checks in a time window. The import API counts them in its memory.
- The import API keeps its own minimum interval for each host ([0024](0024-limits-for-users-and-for-requests-to-the-sources.md)).
- A check that cannot finish does not block the start of an import.

## Consequences

- The import API can now reach public hosts on port 443. The check of the host in the code is the first layer for it, as for the worker. The egress policy is the second layer.
- The import API still holds no JWT private key ([0011](0011-worker-creates-a-short-lived-jwt-for-the-user.md)).
- The upper limit of requests to a host grows by the rate of one more process.
- The limit of a user is lost when the import API restarts. It is not exact when more than one instance of the import API runs.
- Each import reads the source two times: one time for the check and one time in the worker.
- The result of a check is no guarantee. The share can end before the worker reads the board.
- The import API loads the reader code. [0014](0014-one-module-for-each-source.md) kept this code out of the import API.
