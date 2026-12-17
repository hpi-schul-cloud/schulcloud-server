# Runbook: Board import, failure rate of a source

Alert: `Board import: failure rate of a source`

## Meaning

In the last hour, more than half of the import jobs of one source ended with the status `failed`. One failed job is sufficient when it is the only job of the source. Failures with the cause `user` are not included: there the account or the rights of the user changed after the start of the import.

The users of these jobs get an error message in place of the imported board.

The labels of the alert give the cluster (`source`), the namespace and the source of the import (`import_source`).

## Checks

1. Open the dashboard `Board import` for the cluster and the namespace of the alert, and select the source of the alert.
2. Look at the panel `Failed jobs for each cause and reason`. The cause and the reason show where the fault is.
3. Compare with the other sources in the panel `Failure share for each source`. If all sources fail, the fault is not in one source.
4. Search the logs of the worker and of the import API for `Board import job failed`. Each log entry has the ID of the job and the reason.

## Cause and solution

| Cause | Reasons | Type | Solution |
|-------|---------|------|----------|
| `source` | For example `source-not-readable`, `source-link-rejected`, `source-board-type-not-supported` | Source or application | The source did not give a board that the import can read. Some failures of this type are normal: users give links to boards that are not public. If almost all jobs of the source fail, the source changed or blocks the requests. Set the switch of the source to off in the runtime configuration (`superhero-dashboard`), and tell the development team. They must change the module of the source |
| `system`, one source | `max-attempts`, `max-duration` | Source or application | The import runs did not work or took too long. If only one source has these failures, the source is slow or not reachable. Set the switch of the source to off and tell the development team |
| `system`, all sources | `max-attempts`, `max-duration`, `job-not-published` | Platform | A service that the import needs does not work: MongoDB, RabbitMQ, the server API, the files storage or the egress to the internet. Check these services and the network policies of the import API and the worker |
| `system` | Other reasons | Application | A fault in the import. Give the reasons and the IDs of some jobs to the development team |

The exact names of the reasons are the values of the label `reason`.

When a user removes an overdue job from the list of imports, the import API sets the job to `failed` with the reason `max-duration`. No worker ended this job, thus the cause can be a lost message and not the source (see [overdue-jobs.md](overdue-jobs.md)). Find such a job in the log of the import API before you set the switch of the source to off.

A job that the worker cannot read has the source `unknown` and the reason `job-unreadable`. One such job is sufficient for the alert, because the source `unknown` has no finished jobs. Give the ID of the job from the log entry `Board import job failed` to the development team.

The switch of a source stops only new imports. A change has an effect without a deployment. Set the switch to on again when the fault is corrected.
