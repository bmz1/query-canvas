# Chart Gallery

## Sub-features

- Viewing all pinned charts/dashboards across conversations on `/gallery`.
- Switching between `Grid` and `Canvas` layout modes (persisted in metadata DB).
- Filtering charts by text search, database pill, and global date range (`All time`, `30d`, `90d`, `12m`, `YTD`).
- Zero-LLM live SQL refresh (`Refresh` per card and `Refresh all`).
- Opening a saved chart's source conversation thread or inspecting its SQL/A2UI frames.

## How to get to it (user POV)

Click **Gallery** in the left sidebar (or navigate directly to `http://localhost:5180/gallery`).

## Driving it with browser + HTTP checks

- Navigate to `/gallery` and confirm `GET /api/artifacts` and `GET /api/gallery/layout` both return HTTP `200`.
- Verify header badge displays `<N> saved` matching `artifacts.length` from `GET /api/artifacts`.
- Toggle **Canvas** then back to **Grid**, checking `PUT /api/gallery/layout` returns `200` and verifying `GET /api/gallery/layout` reflects the saved `viewMode` (restore original `viewMode` afterwards).
- Type a partial title into `input[aria-label="Filter saved charts"]`, confirm cards narrow, then click `button[aria-label="Clear filter"]`.
- Click **All databases** / a database pill and date range pills (`30d`, then back to `All time`).
- When at least one artifact with `sqlText` exists, trigger **Refresh all** (or a single card refresh) and verify `POST /api/surfaces/<surfaceId>/refresh` returns HTTP `200` with updated rows and `0` LLM calls.

## Gotchas

- On a completely empty `chatdb_meta` database with no pinned surfaces yet, `/gallery` renders its empty state and `Refresh all` is disabled — report that precondition explicitly if testing refresh rather than claiming refresh passed.
- Remember to restore `layout.viewMode` and `layout.dateRange` if you changed them during verification.
