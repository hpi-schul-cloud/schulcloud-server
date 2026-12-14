# 0029 - Limit of parallel source checks for each user

## Status

Accepted (2026-12-14)

Adds a second limit to the checks of [0028](0028-import-api-reads-the-source-for-a-check.md).

## Context

All checks on one instance of the import API share one queue for each entry of the permitted hosts, because of the minimum interval between requests ([0024](0024-limits-for-users-and-for-requests-to-the-sources.md)). The limit of checks for each user counts checks in a time window. It does not limit how many checks of one user run at the same time. One user with many parallel checks fills the queue. The checks of other users then wait until their time limit ends.

Rejected alternatives:

- A check above the limit waits for a free place: the wait uses the time limit of the check, so the check ends without a result in most cases. The API also must keep a queue for each user.
- A new check stops the oldest check of the user: a second browser tab stops the check of the first tab.
- A fair queue for each host entry that takes the users in turns: it changes the checked client for a problem that only the checks have.

## Decision

- The import API limits the number of checks that run at the same time for each user. It counts in its memory, as the limit in the time window does.
- The import API rejects a check above the limit with the HTTP status 429 and the same error type as the limit in the time window. The check does not wait. A rejected check does not count in the time window.
- The import API stops a check when the client closes the request. The check then leaves the queue of the host entry and frees its place.
- The client stops the request of a check when it does not need the result any longer.

## Consequences

- The requests of one user in the queue of a host entry are limited to the requests of the permitted parallel checks. The checks of other users wait behind these requests at most.
- The client shows a rejected check like a check that did not finish. The user can still start the import.
- The limit is for each instance of the import API. With more than one instance, a user can run more checks.
- A client that does not stop its requests can reach the limit with old checks. Each of these checks ends at its time limit at the latest.
- A check that the client stopped is not part of the metrics of the checks.
