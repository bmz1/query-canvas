# SQL & Metrics

## Sub-features

- Read-only SQL editor execution with row count and execution latency summary.
- Engine-specific read-only SQL guard rejection on write/DDL statements.
- CSV/JSON export controls on query results.
- Semantic metrics listing, starter metric seeding, custom metric creation, and deletion.

## How to get to it (user POV)

From `/` or `/t/$threadId`, click **SQL** in the top-right header to open the `SQL` tab, or open the right drawer and select **Metrics**.

## Driving it with browser + HTTP checks

### SQL Tab
- Fill the SQL textarea with a safe read-only query, e.g.:
  `SELECT region, COUNT(*) AS order_count FROM public.orders GROUP BY 1 ORDER BY 2 DESC`
- Click **Run** and verify `POST /api/query/execute` returns HTTP `200` with `rowCount: 4` and rendered `A2uiDataTable` subtitle showing `<N> rows · <M>ms` plus export buttons.
- Negative check: enter `DELETE FROM public.orders` and click **Run**. Confirm the UI displays an error banner (`POST /api/query/execute` returns `400`) and zero rows are deleted.

### Metrics Tab
- Switch to **Metrics** and confirm `GET /api/connections/<id>/metrics` returns `200` and renders existing metrics (on sample DB, starter metrics include `Active MRR`, `Paid Orders`, `Paid Revenue`).
- Click **Add**, fill display name, snake_case key (use a disposable key like `verify_tmp_count`), SQL expression (`COUNT(*)`), save, and confirm:
  - `POST /api/connections/<id>/metrics` returns `200`.
  - A fresh `GET /api/connections/<id>/metrics` contains `verify_tmp_count`.
- Delete the disposable `verify_tmp_count` metric in the UI and confirm `DELETE /api/connections/<id>/metrics/<metricId>` returns `200` and `GET /api/connections/<id>/metrics` no longer lists it.

## Gotchas

- `SQL` enforces read-only transactions and `SQL_MAX_ROWS` (default `1000`). Do not expect more than 1,000 rows in manual SQL output.
- Duplicate metric keys for the same connection intentionally return HTTP `400`.
- Always delete any test metric created during verification so `chatdb_meta` stays clean.
