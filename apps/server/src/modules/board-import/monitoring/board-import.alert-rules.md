# Alert rules of the board import

`board-import.alert-rules.yaml` contains the alert rules of the board import. The file is the export of the rule group `board-import` from Grafana, in the format for the file provisioning of Grafana.

| Rule | Fires when | Runbook |
|------|------------|---------|
| Board import: overdue jobs | A job has the status `running` for 10 minutes after the maximum duration of a job | [overdue-jobs.md](runbooks/overdue-jobs.md) |
| Board import: queue is not processed | For 15 minutes, more than 10 messages wait in the queue, or messages wait and the queue has no consumer | [queue-not-processed.md](runbooks/queue-not-processed.md) |
| Board import: failure rate of a source | In 1 hour, more than half of the jobs of a source fail, with a minimum of 1 failed job | [source-failure-rate.md](runbooks/source-failure-rate.md) |

Each rule has the annotation `runbook_url` with the link to its runbook.

## Data

- The rules read the central VictoriaMetrics of a Grafana instance. Its label `source` is the name of the cluster. Each rule gives one alert for each cluster and namespace, and the rules with the label `import_source` one alert for each source of the import. Thus one rule group applies to all instances of a Grafana.
- A query that finds no fault returns no data. For this reason the rules have the state `OK` for no data. Thus missing metrics do not cause an alert: for example, when the import API cannot count the jobs in the database, or when the metrics of the import API or of RabbitMQ are not collected.
- The values of the open jobs come from the import API, which reads them from the database. Thus they are available while no worker runs.

## Notifications

On the Dev Grafana, the rules send to the contact point `Board Import Slack`, which posts to a Slack channel. The contact point is set in each rule (`notification_settings`), and the rules have no label `rc-target`. Thus the notification policies of the team chat do not apply.

## Change a rule

Grafana does not deploy the file automatically.

1. Change the rule in the Grafana of the Dev clusters, folder `Playground`, rule group `board-import`.
2. Export the rule group as YAML.
3. Replace `board-import.alert-rules.yaml` with the export.

## Staging and production

The Grafana of the Dev clusters shows only the Dev clusters. Do these steps in the Grafana instance that shows staging and production.

1. Make sure that the contact point of the rules exists in the target Grafana, or change `notification_settings` in the file. To use the notification policies of the target Grafana, remove `notification_settings` and add the label `rc-target`.
2. Set `datasourceUid` to the UID of the VictoriaMetrics data source of the target Grafana.
3. Set `folder` to the folder for the rules. The export has an empty folder name.
4. Create the rule group. An administrator can use the file provisioning or the provisioning API of Grafana (`/api/v1/provisioning/alert-rules`). Without this access, create the rules by hand with the values of the file.
