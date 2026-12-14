# 0028 - The import API reads the source for a check

## Status

Accepted (2026-12-14)

Changes the rule "Only the worker reads the source" of [0004](0004-egress-policy-for-the-import-api.md) and the rule "A source has two Nest modules" of [0014](0014-one-module-for-each-source.md).

## Context

A user learns of a wrong link or a board that is not shared only after the start of an import. A check before the start shows this early. The worker cannot answer a check quickly: it scales from zero and has one job at a time ([0010](0010-scale-the-import-worker-with-the-queue-length.md)).

## Decision

- The import API reads the source for a check. It uses the checked client and all rules of [0013](0013-checked-requests-to-the-sources.md).
- The reader of a source has a second function that gives a summary of the board: the title and the number of sections and cards. The source decides which requests the summary needs. The check calls only this function, not the full read and not the planner.
- Each source is one Nest module. The import API and the worker both import it.
- The egress policy of the import API permits port 443 to public addresses, as the policy of the worker does ([0009](0009-egress-policy-for-the-import-worker.md)).
- The check creates no job and stores nothing. The worker reads the board again.
- A check has a time limit, and each user has a limit of checks that the import API counts in its memory. A check that cannot finish does not block the start of an import.
- Each user also has a limit of checks that run at the same time, so that the checks of one user do not fill the queue of a host entry ([0024](0024-limits-for-users-and-for-requests-to-the-sources.md)). The import API rejects a check above this limit. The check does not wait, because the wait would use its time limit. The import API stops a check when the client closes the request.

Rejected: a check in the worker through RabbitMQ (slow after a cold start, waits behind an import), a third deployment for checks, and a check that keeps the board for the import (content without a job).

## Consequences

- The import API can reach public hosts on port 443. The check of the host in the code is the first layer, the egress policy is the second. The import API still holds no JWT private key ([0011](0011-worker-creates-a-short-lived-jwt-for-the-user.md)).
- Each import reads the source two times. The result of a check is no guarantee, and its numbers can differ from the import.
- The limit of a user is lost at a restart and is not exact with more than one instance of the import API. The import API adds its own minimum interval to the requests to a host ([0024](0024-limits-for-users-and-for-requests-to-the-sources.md)).
