# 0027 - Growing retry delay and logged cause of a failed attempt

## Status

Accepted (2026-12-10)

## Context

[0008](0008-retry-import-jobs-through-redelivery.md) gives a failed attempt back to the queue after a fixed delay. With this delay, all attempts of a job can end within less than a minute. A short failure of a source or of the network then sets the job to `failed`, although the same import works some seconds later.

The worker does not log the error of a failed attempt, because the error can contain contents or links of the source (see [0013](0013-checked-requests-to-the-sources.md)). Thus the logs do not show why an attempt failed.

## Decision

- The retry delay doubles after each failed attempt, up to a maximum. The maximum is the limit for the delay that [0008](0008-retry-import-jobs-through-redelivery.md) already has, because the delay counts against the acknowledgement timeout of RabbitMQ. A job has more attempts, so that the attempts together cover a failure of some minutes.
- For each attempt that fails with an error that permits a new attempt, the worker logs the type of the error, a code and an HTTP status. It does not log the message or other fields of the error.
- A temporary error of a source has a code that tells the cause without data of the source: the code of the network error (for example `ECONNRESET`), a status for a temporary error after all retries of the request, or an answer that the reader cannot use.
- A code of another error is logged only when it is a constant (upper case letters, digits and underscores) or a number.

## Consequences

- A job that fails in each attempt gets its end status some minutes later than before.
- During the delay, the message keeps its prefetch slot, as in [0008](0008-retry-import-jobs-through-redelivery.md). A worker that waits for the delay does not take other jobs.
- The logs show whether an attempt failed because of the network, the source or the application.
