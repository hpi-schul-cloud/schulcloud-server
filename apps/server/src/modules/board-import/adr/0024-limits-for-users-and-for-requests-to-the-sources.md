# 0024 - Limits for users and for requests to the sources

## Status

Accepted (2026-12-07)

Replaces the rule "The client has no retry of its own" in [0013](0013-checked-requests-to-the-sources.md).

The import API also keeps a minimum interval for each entry of the permitted hosts and a limit of checks for each user, see [0028](0028-import-api-reads-the-source-for-a-check.md) (2026-12-14).

## Context

Only the prefetch count and the maximum number of workers limit the load on the SchulCloud and on the sources ([0010](0010-scale-the-import-worker-with-the-queue-length.md)). A temporary error of a source uses one of the few attempts of a job ([0008](0008-retry-import-jobs-through-redelivery.md)).

Rejected alternatives:

- A limiter that all workers share, in MongoDB or Valkey: it needs a write for each request or new infrastructure. The maximum number of workers already gives an upper limit.
- A queue for each source: it limits parallel imports, not requests.

## Decision

- The import API rejects a new job when the user has too many jobs without an end status. Only jobs younger than a maximum age count, so that a job that never gets an end status does not block its user until it expires. The API checks the limit before it reads the source.
- Each worker keeps a minimum interval between its requests to the hosts of one entry in the list of permitted hosts of a source. An entry with a wildcard covers all subdomains of a domain. Thus all these subdomains share one interval. The workers share no state. The upper limit for an entry is the rate of one worker multiplied by the maximum number of workers.
- The checked client repeats a request after the status 408, 429 or 5xx. The wait time doubles with each retry up to a maximum. A `Retry-After` header of the source replaces the wait time. If it is above the maximum, the attempt fails.
- When the retries are used up, the attempt fails as before ([0008](0008-retry-import-jobs-through-redelivery.md)).

## Consequences

- The minimum interval and the maximum number of workers must be changed together.
- The interval is for each entry of the permitted hosts, not for each source. A user cannot get more requests to a source with more subdomains, for example the subdomains of schools. The number of intervals in the memory of a process stays small.
- A worker uses only its part of the permitted rate, also when the other workers have no work.
- The wait times are part of the maximum duration of a job ([0008](0008-retry-import-jobs-through-redelivery.md)).
- Parallel requests of one user can exceed the limit, because the count and the creation of the job are separate operations.
- A job that waits or runs longer than the maximum age does not count, so a user can then exceed the limit.
