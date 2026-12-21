# Schema Drawer

## Sub-features

- Initial auto-expansion of `orders` (or first table) once per connection, without re-expanding after user collapse.
- Collapse and expand table/view rows to inspect columns, primary keys, foreign keys, and data types.
- Filter tables and columns via the search input.
- Insert `@<tableName> ` mentions into the chat composer prompt.
- Docked 25-row table preview via the `Eye` button (with loading spinner, active highlight, toggle-off, and `Dismiss`).
- Live schema re-sync with change diff banner.

## How to get to it (user POV)

From `/` or any conversation thread `/t/$threadId`, click the **Schema** button in the top-right header (or switch to the **Schema** tab inside the open right drawer).

## Driving it with browser + HTTP checks

- Confirm `Schema` tab shows discovered tables (11 tables/views on `Northstar Cloud (Sample)`).
- Verify `orders` starts expanded (`button[aria-expanded="true"]`), click it, confirm `aria-expanded="false"` and columns (`order_number`, `ordered_at`) disappear and remain collapsed. Click again to confirm it re-expands.
- Confirm `button[aria-label="Mention orders"]` and `button[aria-label="Preview orders"]` are visible without hovering.
- Type into `input[placeholder="Filter tables…"]` (e.g. `cat`), confirm list narrows to matching tables/columns, then clear the input.
- Click `button[aria-label="Preview orders"]`:
  - Verify `POST /api/connections/conn_sample_northstar/preview` returns HTTP `200` with 25 rows.
  - Verify `button[aria-label="Preview orders"]` has `aria-pressed="true"`.
  - Verify the docked `public.orders` preview header, `Dismiss` button, and table rows render immediately inside the visible viewport without scrolling the drawer.
- Click `button[aria-label="Preview orders"]` again and confirm the preview closes and `aria-pressed="false"`.
- Click `button[aria-label="Preview categories"]`, confirm HTTP `200` and 4 rows docked in viewport, then click `Dismiss`.
- Click `button[aria-label="Mention orders"]` and confirm `@orders ` is inserted into the composer textarea (clear it afterwards so nothing is sent).
- Optional: click `button[title="Re-sync schema"]` and confirm `POST /api/connections/<id>/sync` returns `200` and toast reports status.

## Gotchas

- `orders` auto-expansion is keyed per connection via `initializedConnectionId` ref in `SchemaTab.tsx`. Reload the page or switch connections to test default expansion again.
- The preview pane docks at the bottom of the drawer (`max-h-[50%]`) only when `RightDrawer` sets `overflow-hidden flex flex-col` for `tab === 'schema'`. Verify on a standard viewport (e.g. `~800px` tall) that rows appear above the fold without scrolling the whole drawer.
- Do not send the composer prompt after verifying `@orders ` insertion unless also testing chat streaming.
