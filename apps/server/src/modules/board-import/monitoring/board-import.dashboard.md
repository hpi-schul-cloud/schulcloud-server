# Dashboard of the board import

`board-import.dashboard.json` is the Grafana dashboard `Board import`. It shows the jobs for each source and result, the duration and the wait time, the failure share, the open and overdue jobs, the length of the queue and the number of workers.

The variables select the data source, the cluster, the namespace and the sources of the import.

## Data

- The import metrics (`sc_board_import_*`) come from the import API and the import worker.
- The length of the queue comes from the metrics of RabbitMQ, the number of workers from `kube-state-metrics`.
- The label `source` is the name of the cluster. The central monitoring sets it. The source of an import is the label `import_source`.

## Change the dashboard

Grafana does not deploy the file automatically.

1. Change the dashboard in the Grafana of the Dev clusters, folder `Playground`.
2. Export the dashboard as JSON.
3. Replace `board-import.dashboard.json` with the export.

## Staging and production

The Grafana of the Dev clusters shows only the Dev clusters. Do these steps in the Grafana instance that shows staging and production.

1. In the target Grafana, open `Dashboards` → `New` → `Import`.
2. Upload `board-import.dashboard.json` and select the folder.
3. Select the VictoriaMetrics data source in the variable `Data source`, if Grafana did not select it.
