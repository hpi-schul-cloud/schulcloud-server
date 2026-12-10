# Runbook: Board import, queue is not processed

Alert: `Board import: queue is not processed`

## Meaning

Messages wait in the RabbitMQ queue `board-import-job` for 15 minutes, and one of these conditions is true:

- More than 10 messages wait.
- No worker consumes the queue.

Each message is one import job. The users of these jobs see an import that does not start, or that starts late.

The labels of the alert give the cluster (`source`) and the namespace.

## Checks

1. Open the dashboard `Board import` for the cluster and the namespace of the alert. Look at the panels `Messages in the queue`, `Workers`, `Created jobs for each source` and `Duration of a job for each source`.
2. Look at the pods of the worker and at the scaling:

   ```sh
   kubectl --kubeconfig <file> -n <namespace> get pods -l app=board-import-worker
   kubectl --kubeconfig <file> -n <namespace> describe scaledobject board-import-worker-scaledobject
   ```

3. Read the logs of the worker. `Board import job goes back to the queue` shows a job that failed in one attempt and that the worker tries again.

## Cause and solution

| Finding | Type | Solution |
|---------|------|----------|
| No worker pod runs, and the namespace is a Dev namespace that is not active | None | The activator of the namespace scaled the worker to 0. Activate the namespace again, or ignore the alert |
| No worker pod runs | Platform | The scaling does not start a worker. Check KEDA, the `ScaledObject` and the secret of its RabbitMQ trigger. Start a worker by hand if necessary: `kubectl --kubeconfig <file> -n <namespace> scale deployment board-import-worker-deployment --replicas=1` |
| Worker pods are pending or start again and again | Platform or application | Read the events and the logs of the pod. Missing resources, a missing secret or no connection to MongoDB or RabbitMQ is a fault of the platform. An error at the start of the app is a fault of the application |
| The maximum number of workers runs, and users create more jobs than the workers can process | Platform | The capacity is too small. Increase `BOARD_IMPORT_WORKER_MAX_REPLICA_COUNT` in `dof_app_deploy`. Increase `BOARD_IMPORT_SOURCE_REQUEST_MIN_INTERVAL_IN_MILLISECONDS` and the intervals in `BOARD_IMPORT_SOURCE_REQUEST_MIN_INTERVALS_BY_HOST` by the same factor. Otherwise the requests to the sources increase above their limit ([ADR 0024](../../adr/0024-limits-for-users-and-for-requests-to-the-sources.md)) |
| The workers run, but the jobs take much longer than usual or are tried again and again | Source or application | Find the source in the panels for the duration and the retried attempts. If one source is slow or blocks the requests, set its switch to off in the runtime configuration (`superhero-dashboard`). Then no new jobs for this source start. Tell the development team |

The switch of a source stops only new imports. The jobs that wait in the queue continue.
