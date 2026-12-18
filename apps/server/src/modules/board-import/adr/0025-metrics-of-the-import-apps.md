# 0025 - Metrics of the import apps

## Status

Accepted (2026-12-07)

The import apps also give metrics of the jobs: the created, finished, failed, open and overdue jobs, the repeated attempts, the duration and the wait time (2026-12-07). The import API also gives metrics of the source checks: their number and their duration (2026-12-14). This replaces the last consequence: failed and repeated jobs are visible in the metrics.

## Context

The monitoring did not collect metrics of the board import. Without metrics, we cannot see the load, the memory use or the errors of the import API and the import worker. The other apps of the server give their metrics to Prometheus through a separate metrics server on port 9090.

## Decision

- The import API and the import worker each start the metrics server (`createMetricsServer`) on port 9090. The config maps set `FEATURE_PROMETHEUS_METRICS_ENABLED` to `true`.
- The worker does not collect route metrics. Its only route is the health check.
- The Ansible role `board-import` adds a `ServiceMonitor` for the service of the API and a `PodMonitor` for the worker. The worker has no service.

## Consequences

- The worker serves `/metrics` on port 9090 in addition to `/internal/health` (see [0003](0003-own-module-apps-and-ansible-role.md)).
- Prometheus in the namespace `monitoring` must reach port 9090 of the two apps. The network policies of the role permit this.
- When KEDA scales the worker, the worker runs only while there are import jobs (see [0010](0010-scale-the-import-worker-with-the-queue-length.md)). Then its metrics have gaps. Without KEDA, the worker runs all the time, and a missing series shows a problem.
- The worker gives only the default process metrics (CPU, memory, event loop). Failed or retried import jobs are not visible in the metrics yet.
