# Runbook: Board import, overdue jobs

Alert: `Board import: overdue jobs`

## Meaning

One or more import jobs have the status `running`, but they started before the maximum duration of a job (`BOARD_IMPORT_JOB_MAX_DURATION_IN_MINUTES`). A worker sets each job to `finished` or `failed` before this time is over. Thus no worker processes these jobs any more.

The users of these jobs see an import that does not end.

The labels of the alert give the cluster (`source`), the namespace and the source of the import (`import_source`).

## Checks

1. Open the dashboard `Board import` for the cluster and the namespace of the alert. Look at the panels `Overdue jobs`, `Workers` and `Messages in the queue`.
2. Look at the pods of the worker:

   ```sh
   kubectl --kubeconfig <file> -n <namespace> get pods -l app=board-import-worker
   kubectl --kubeconfig <file> -n <namespace> describe scaledobject board-import-worker-scaledobject
   ```

3. Look at the queue `board-import-job` in RabbitMQ: the number of messages, the number of messages that are not acknowledged and the number of consumers.
4. Search the logs of the worker for the messages `Board import job goes back to the queue` and `Board import job message not acknowledged because the channel is closed`. The first message has the ID of the job.

## Cause and solution

| Finding | Type | Solution |
|---------|------|----------|
| No worker pod runs, and messages wait in the queue | Platform | The scaling does not start a worker. Check KEDA and the `ScaledObject`. Start a worker by hand if necessary: `kubectl --kubeconfig <file> -n <namespace> scale deployment board-import-worker-deployment --replicas=1` |
| Worker pods start again and again, or do not become ready | Platform or application | Read the events and the logs of the pod. Missing memory, a missing secret or no connection to MongoDB or RabbitMQ is a fault of the platform. An error at the start of the app is a fault of the application |
| The worker cannot write to MongoDB: the logs show errors of the MongoDB connection, and the jobs go back to the queue again and again (`Board import job goes back to the queue`) | Platform | Check MongoDB and the network policy of the worker |
| The queue is empty, workers run, and the jobs stay `running` | Application | The message of the job is lost. Give the IDs of the jobs to the development team |

When the cause is corrected and the message is still in the queue, the next worker takes the job. It sets the job to `failed`, because the maximum duration or the maximum number of attempts is over. The alert then ends. The user can start the import again.

When the message is lost, the job keeps the status `running` until its deletion period ends. The alert stays active for this time, or until the user removes the job from the list of imports. This sets the job to `failed`, and the user can start the import again. The log of the import API then has the message `Board import job failed` with the ID of the job and the reason `max-duration`.
