# 0024 - Limits for users and for requests to the sources

## Status

Accepted (2026-12-07)

Replaces the rule "The client has no retry of its own" in [0013](0013-checked-requests-to-the-sources.md). Answers the open question of [0010](0010-scale-the-import-worker-with-the-queue-length.md): a queue for each source is not necessary for the throttling.

## Context

The import must protect the SchulCloud and the sources from too many requests, also during the peak load before the licences of the users end. Until now, only the prefetch count and the maximum number of workers limited the load ([0007](0007-acknowledge-import-job-after-the-end-status.md), [0010](0010-scale-the-import-worker-with-the-queue-length.md)). A temporary error of a source failed the attempt of the job, and a job has only a small number of attempts ([0008](0008-retry-import-jobs-through-redelivery.md)).

It is not known if the sources have rate limits. All workers of an instance probably use the same address for their requests, so a source sees them as one client.

Rejected alternatives:

- A limiter that all workers share, in MongoDB: the rate of a host is exact and does not depend on the number of workers. It needs a new collection and one write for each request to a source.
- A limiter that all workers share, in the session Valkey: that store is for sessions. An own Valkey for the import is new infrastructure.
- A queue and a worker deployment for each source: this limits the number of parallel imports of a source, not the number of requests. It cannot give different limits to the hosts of one source, and it is the largest change in the deployment.

## Decision

- The import API counts the jobs of a user that have no end status. When the user is at the limit, the API rejects the start of a new job with the status 429 and an own error type. The client shows a text for this error type.
- Each worker keeps a minimum interval between two of its requests to the same host. This applies to each request of the checked client ([0013](0013-checked-requests-to-the-sources.md)), also to a redirect and to a file. One host can have an own interval.
- The workers do not share the state of the throttling. The upper limit of the request rate to a host is the rate of one worker multiplied by the maximum number of workers.
- The checked client repeats a request when the source answers with the status 408, 429 or 5xx. The wait time doubles with each retry and has a maximum.
- When the source sends the header `Retry-After`, the client waits for this time. If this time is above the maximum wait time, the client does not wait and the attempt fails.
- The wait time before a retry applies to all requests of the worker to that host.
- When the retries are used up, the attempt fails as before, and the broker delivers the message again ([0008](0008-retry-import-jobs-through-redelivery.md)).
- A network error and a timeout fail the attempt at once, as before.
- The limits are part of the configuration of the import API and of the worker.

## Consequences

- The minimum interval and the maximum number of workers must be changed together. A higher number of workers increases the request rate to each host.
- A worker uses only its part of the permitted rate, also when the other workers have no work. An import is then slower than the source permits.
- A worker learns only from its own requests that a source throttles. The other workers continue until they get such an answer themselves.
- The wait times are part of the maximum duration of a job ([0008](0008-retry-import-jobs-through-redelivery.md)). A source that throttles for a long time can fail a job at the maximum duration.
- The count of the open jobs and the creation of the job are two database operations. Requests of a user at the same time can bring the user above the limit.
- A job that stays `running` because no worker starts again ([0008](0008-retry-import-jobs-through-redelivery.md)) counts for the limit of its user until it has an end status or expires ([0006](0006-delete-import-jobs-after-30-days.md)).
- A source that is blocked or slow still holds up the jobs of the other sources in the one queue. A queue for each source stays possible when this becomes a problem.
