# Chat & Connections

## Sub-features

- Welcome screen (`Load Sample Database`, `Connect database` 4-step wizard) when no connection is active, or centered composer with starter chips when connected.
- Conversation persistence and replay on refreshable `/t/$threadId` routes.
- Streaming SSE chat turn (`/api/chat/:conversationId/stream`) rendering reasoning steps, A2UI surfaces (`createSurface` → `updateComponents` → `updateDataModel`), and narrative prose.
- Right-drawer `Canvas` (pinned side-by-side surface) and `A2UI` (protocol frame inspector) tabs.
- Interactive surface RPCs (`rename_surface`, `update_chart_spec`, `paginate_surface`, `change_time_grain`, `sort_surface`, `filter_surface`).

## How to get to it (user POV)

Visit `/` to start a new chat or load/connect a database, or click an existing conversation in the left sidebar (navigates to `/t/$threadId`).

## Driving it with browser + HTTP checks

### Without sending a live LLM turn (safe default)
- Open an existing thread `/t/$threadId` (if present in `GET /api/conversations`) and confirm `GET /api/conversations/<id>` returns HTTP `200` with `conversation`, `messages`, and `surfaces`.
- Confirm charts/tables render cleanly without React error boundaries or console errors.
- Open **A2UI** and **Canvas** tabs in the right drawer to verify frame inspector and side-by-side surface rendering.

### With a live LLM turn (only when a provider key is configured)
- Check `doctor.json` (`endpoints.settings.providersConfigured`) first — at least one provider must be `true`.
- Submit a simple prompt (e.g., a starter chip) on `/`, verify `POST /api/chat/<id>/stream` returns `200 text/event-stream` with `event: done` (single terminal event, no `event: error`).
- Reload `/t/<id>` and confirm `GET /api/conversations/<id>` replays both the persisted user/assistant messages and rendered surface.
- Delete the temporary test conversation via the sidebar trash button (`aria-label="Delete chat"`) when done.

## Gotchas

- Live LLM chat turns require at least one configured API key in Settings or `.env`. If none is configured, mark live streaming as blocked by precondition rather than stubbing the provider.
- In default `schema_only` privacy mode, AI drill-down actions carrying selected cell values are intentionally rejected with HTTP `400` (`POST /api/chat/:id/action`).
- `POST /api/chat/:conversationId/stream` for a non-existent conversation must return HTTP `404` JSON before SSE hijack.
- On an empty DB, clicking **Load Sample Database** requires `sample-postgres` (`127.0.0.1:5453`) to be running and seeded by `docker/sample-seed/01_init.sql`.
