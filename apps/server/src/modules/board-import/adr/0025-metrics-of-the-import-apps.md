# 0025 - Metrics of the import apps

## Status

Accepted (2026-12-07)

## Context

The monitoring did not collect metrics of the board import. Without metrics, we cannot see the load, the memory use or the errors of the import API and the import worker. The other apps of the server give their metrics to Prometheus through a separate metrics server on port 9090.

## Decision

- The import API and the import worker each start the metrics server (`createMetricsServer`) on port 9090. The config maps set `FEATURE_PROMETHEUS_METRICS_ENABLED` to `true`.
- The worker does not collect route metrics. Its only route is the health check.
- The Ansible role `board-import` adds a service port and a `ServiceMonitor` for each app. The worker gets a service for this.

## Consequences

- The worker serves `/metrics` on port 9090 in addition to `/internal/health` (see [0003](0003-own-module-apps-and-ansible-role.md)).
- Prometheus in the namespace `monitoring` must reach port 9090 of the two apps. The network policies of the role permit this.
- The worker runs only while there are import jobs (see [0010](0010-scale-the-import-worker-with-the-queue-length.md)). Thus its metrics have gaps.
