---
name: verify-querycanvas
description: "Launch, health-check, and drive QueryCanvas (React 19 + Vite web UI on :5180 and Fastify + Effect v4 API on :4100) end-to-end in a real browser with persisted-state checks and surviving proof artifacts. Use when verifying UI flows, schema/SQL/metrics drawers, chart gallery, settings, or backend API changes in QueryCanvas."
---

# Verify QueryCanvas

End-to-end verification playbook for **QueryCanvas** (local-first conversational analytics for PostgreSQL and ClickHouse).

## Surface & Isolation

- **Primary surface:** React 19 + Vite 6 web UI at `http://localhost:5180` (routes: `/`, `/t/$threadId`, `/gallery`).
- **Backend API:** Fastify 5 + Effect v4 (`effect@4.2.1`) server at `http://127.0.0.1:4100` (proxied from Vite via `/api`).
- **Databases (Docker Compose):**
  - `app-postgres` (`127.0.0.1:5452`, DB `chatdb_meta`) — metadata, conversations, metrics, pinned surfaces, encrypted credentials.
  - `sample-postgres` (`127.0.0.1:5453`, DB `northstar_analytics`, read-only role `sample_ro`) — seeded Northstar SaaS dataset (9 tables, 2 views, 1,440 orders).
- **Isolation limitation:** Two browser-driven instances **cannot** run side by side against the same checkout. `apps/web/vite.config.ts` hardcodes the `/api` proxy target to `http://127.0.0.1:4100`, and both servers share `chatdb_meta` on port `5452`. `scripts/stack.sh launch` refuses to start if port `4100` or `5180` is already occupied. Never double-drive someone else's live session without checking `doctor` first.

## Prerequisites

1. `.env` configured (copy `.env.example` and set `APP_ENCRYPTION_KEY` to 64 hex chars via `openssl rand -hex 32`).
2. Local Postgres services running: `docker compose up -d`.
3. Server built so `apps/server/dist/index.js` matches current `apps/server/src/`:
   - `pnpm build` (or `./node_modules/.bin/tsc -p apps/server/tsconfig.build.json`).
   - Note: `apps/web` runs directly via Vite from source; no web build is needed for browser verification.

## Launch

Start both the compiled Fastify API server and the Vite dev server with tracked PIDs:

```bash
.agents/skills/verify-querycanvas/scripts/stack.sh launch
# or keep both servers attached to the current shell (stops cleanly on SIGINT/SIGTERM):
.agents/skills/verify-querycanvas/scripts/stack.sh launch --foreground
```

- Optional flag: `--state-dir /tmp/verify-querycanvas` (stores `server.pid`, `web.pid`, `server.log`, `web.log`).
- What **ready** means (checked before `launch` returns `0`):
  1. `GET http://127.0.0.1:4100/api/health` returns `200` with `{"status":"ok"}` (Fastify listening and metadata migrations complete).
  2. `GET http://localhost:5180/` returns `200` (Vite serving the SPA).
  3. `GET http://localhost:5180/api/health` returns `200` with `{"status":"ok"}` (Vite `/api` proxy working).
  4. `GET http://127.0.0.1:4100/api/connections` succeeds; if zero connections exist, `launch` calls `POST http://127.0.0.1:4100/api/connections/sample` so `sample-postgres` seed readiness (`01_init.sql`, not merely `pg_isready`) is confirmed.
- On failure, `launch` prints log tails, kills only the PIDs it started, and exits non-zero.
- Requires loopback TCP access to `127.0.0.1:4100`, `localhost:5180`, and local Postgres on `127.0.0.1:5452`–`5453`.

## Doctor

Read-only check answering whether the running instance is healthy and worth driving:

```bash
.agents/skills/verify-querycanvas/scripts/stack.sh doctor --out test-results/verify-querycanvas/<run-id>/doctor.json
```

Doctor checks:
- Whether `$STATE_DIR/{server,web}.pid` exist and are alive (distinguishing verification-owned vs externally started processes).
- Whether `apps/server/dist/index.js` exists and flags if any `apps/server/src/**/*.ts` (excluding `*.test.ts`) is newer than the build.
- HTTP health of `:4100/api/health`, `:5180/api/health`, `/api/connections` (count + sample connection presence), and `/api/settings` (default provider + boolean key-presence flags — never prints secrets).
- Exits `0` only when the build exists and all four endpoints return OK; exits non-zero otherwise.

## Drive

Drive the live app through any browser driver (e.g., Playwright, Chrome DevTools / CDP, an agent's built-in browser tool, or manual verification) at `http://localhost:5180`, and verify persisted side effects with any HTTP client (`curl`, Node `fetch`, etc.) against `GET /api/...`. Prefer stable ARIA labels, roles, placeholders, button labels, and route paths over coordinates:

- **Routes:** `/` (Welcome / New chat), `/t/$threadId` (conversation thread), `/gallery` (Chart Gallery).
- **Sidebar:** `New chat`, `Search`, `Gallery`, database switcher dropdown (`Connect database` when empty), `AI Providers`, `button[aria-label="Toggle theme"]`, `button[aria-label="Collapse sidebar"]`.
- **Top drawer buttons / tabs:** `Schema`, `Metrics`, `SQL`, `A2UI`, `Canvas`, `button[aria-label="Close panel"]`.
- **Schema drawer:** `input[placeholder="Filter tables…"]`, `button[title="Re-sync schema"]`, table row toggle buttons with `aria-expanded`, `button[aria-label="Mention <tableName>"]`, `button[aria-label="Preview <tableName>"]` (`aria-pressed`), and `Dismiss`.
- **SQL & Metrics tabs:** SQL textarea (`Run`, read-only limit notice, `CSV`/`JSON` export in `A2uiDataTable`), Metrics `Add` form and starter metrics seeding.
- **Gallery (`/gallery`):** `Grid` / `Canvas`, `input[aria-label="Filter saved charts"]`, `input` clear `aria-label="Clear filter"`, database pills (`All databases`), date range pills (`All time`, `30d`, `90d`, `12m`, `YTD`), `Refresh all`.
- **Settings modal:** Opened via `AI Providers`; sections `General`, `OpenRouter`, `OpenAI`, `Anthropic`, `Gemini`, `Appearance`, `Decision model`, `Privacy & SQL`; close via `Close settings`.
- **Composer:** `ModelSelectorPopover`, privacy toggle (`Schema-only` / `Sample rows`), `@table_name` mention suggestions.

See [`features/README.md`](./features/README.md) for the maintained feature map and per-feature journeys.

## Evidence

Save every run's proof under a named run directory inside the gitignored `test-results/` folder:

```text
test-results/verify-querycanvas/<run-id>/
├── doctor.json
├── <feature>-before.png    # or action capture
├── <feature>-after.png     # resulting state inside viewport
└── evidence.md             # actions performed, HTTP statuses, side-effect checks, console error count
```

Proof standards:
- **Real user path:** Drive actual UI buttons/routes/forms; never call internal setters or test-only endpoints to simulate state.
- **Action + result:** Capture both the trigger/action (e.g., request sent, `aria-pressed="true"`) and the resulting rendered state inside the viewport — not just a scrolled-away or final idle screen.
- **Side effects:** Verify persisted mutations via read-only API reads (e.g., `GET /api/connections/:id/metrics`, `GET /api/gallery/layout`, `GET /api/conversations/:id`, or `POST /api/connections/:id/preview` HTTP `200`).
- **Mock honesty:** No mocking inside live browser verification. Live LLM turns hit configured external AI providers; if no API key is configured, report that precondition explicitly instead of stubbing the provider in the browser.
- **Clean up test data:** If a run creates temporary metrics, conversations, or settings changes against shared `chatdb_meta`, remove them via the UI (or restore prior values) before finishing.

## Cleanup

Tear down only the processes started by `stack.sh launch` and remove scratch PIDs/logs:

```bash
.agents/skills/verify-querycanvas/scripts/stack.sh cleanup
```

- Sends `SIGTERM`, waits up to 5s, escalates to `SIGKILL` only for those recorded PIDs. **Never** kills by process name (`pkill`/`killall`).
- Removes `/tmp/verify-querycanvas` (or the custom `--state-dir`).
- **Never** touches `test-results/verify-querycanvas/` — confirm your proof artifacts still exist after cleanup.

## Helpers

| Script | Invocation | Purpose |
| --- | --- | --- |
| `scripts/stack.sh` | `.agents/skills/verify-querycanvas/scripts/stack.sh launch [--foreground] [--state-dir DIR]` | Guard ports, start API (`:4100`) & Vite (`:5180`) detached (or in foreground), wait for `/api/health`, Vite proxy, and sample DB readiness. |
| `scripts/stack.sh` | `.agents/skills/verify-querycanvas/scripts/stack.sh doctor [--state-dir DIR] [--out FILE]` | Read-only PID, build-freshness, health, connection, and provider-key boolean check. Always prints and writes JSON even when unhealthy. |
| `scripts/stack.sh` | `.agents/skills/verify-querycanvas/scripts/stack.sh cleanup [--state-dir DIR]` | PID-only teardown of verification-started servers and scratch state; preserves `test-results/verify-querycanvas/`. |
