# QueryCanvas

**Local-first conversational analytics for PostgreSQL and ClickHouse.**

Ask a question in plain English, inspect the SQL, and save the result as an interactive chart or dashboard. QueryCanvas runs read-only SQL against the connected database and streams results to the browser. The default [schema-only mode](#privacy--security) keeps query rows out of model tool responses.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js 22.12+](https://img.shields.io/badge/Node-22.12%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![PostgreSQL 17](https://img.shields.io/badge/PostgreSQL-17-4169E1?logo=postgresql&logoColor=white)](https://www.postgresql.org)
[![A2UI v1.0](https://img.shields.io/badge/Protocol-A2UI%20v1.0-6366f1)](#composable-a2ui-v10-catalog)
[![CI](https://github.com/bmz1/query-canvas/actions/workflows/ci.yml/badge.svg)](https://github.com/bmz1/query-canvas/actions/workflows/ci.yml)

![QueryCanvas conversational analytics view with an interactive stacked bar chart](./docs/screenshots/chat-analytics.png)

---

## Features

- **Calm, world-class chat UI** — Centered welcome composer, thread persistence on refreshable `/t/:threadId` routes via TanStack Router, quiet `ChainOfThought` reasoning traces, live side-by-side **Canvas** drawer, Schema explorer, SQL editor, A2UI **Protocol** frame inspector, and `⌘K` command palette.
- **Zero-flicker streaming lifecycle** — A2UI frames (`createSurface` → `updateComponents` → `updateDataModel`) batch cleanly into a single mounted surface. Memoized `A2uiSurfaceView`, charts, and tables stay untouched while reasoning and prose finish streaming.
- **Composable Generative UI (30 A2UI v1.0 components)** — Renders *only* what you ask for: a single chart, KPI card, DataTable, card grid, accordion, progress bars, live threshold slider, or a full multi-panel dashboard on demand.
- **Rich charting (11 chart types)** — `bar`, `stacked_bar`, `horizontal_bar`, `stacked_horizontal_bar`, `line`, `area`, `stacked_area`, `pie`, `donut`, `scatter`, and `composed`. Includes automatic dual Y-axis scaling, automatic long-form-to-wide pivoting for stacked breakdowns (e.g. `month, region, revenue_usd`), slice percentage labels, and stacked hover totals.
- **Schema curation** — Choose the tables and columns available to the model for schema inspection.
- **Read-only queries** — Engine-specific SQL checks, timeouts, and row limits apply to generated queries.
- **Provider selection** — Choose OpenRouter, Gemini, OpenAI, or Anthropic. The optional decision model can route questions and choose visualizations.
- **Saved analyses** — Pin a result in the gallery and refresh it by rerunning its SQL without an AI call.

---

## Screenshots

### Chart Gallery

Saved charts and dashboards across conversations with grid/canvas views, database and date-range filters, and zero-LLM live SQL refresh.

![QueryCanvas Chart Gallery showing pinned interactive charts and filters](./docs/screenshots/chart-gallery.png)

### Schema Explorer & Live Table Preview

Inspect tables, columns, and relationships, mention `@tables` directly in prompts, and preview 25 rows inline in the docked bottom pane.

![QueryCanvas Schema drawer with expanded orders table and docked live row preview](./docs/screenshots/schema-drawer.png)

---

## Architecture

```mermaid
flowchart LR
  Browser["React 19 + shadcn/ui"] -->|chat or refresh| API["Fastify + Effect v4"]
  API <-->|chat and tools| Agent["TanStack AI"]
  Agent <-->|model context| Model["Chat provider"]
  API -->|validated SQL| DB["PostgreSQL or ClickHouse"]
  DB -->|results| Composer["A2UI composer"]
  Composer -->|via Fastify| Browser
  API <--> Meta["Metadata PostgreSQL"]
```

Fastify serves HTTP and streams chat events over SSE with backpressure. Effect 4.2.1 manages the backend runtime, scoped database pools, transactional repositories, provider model caching and retries, connection discovery, surface RPCs, saved analysis refresh, and chat orchestration. TanStack AI runs the tool loop with `inspect_schema` and `execute_readonly_sql` through an isolated Effect bridge. The server builds A2UI components locally, binds the result rows in `updateDataModel`, and sends them to the browser. Refresh reuses the saved SQL and chart configuration.

---

## Quick Start

### Prerequisites

- **Node.js** 22.x (22.12 or later) or 24.x recommended for development and tests
- **pnpm** `10.x` (`corepack enable`)
- **Docker** (for local metadata & sample Postgres databases)

### 1. Clone and configure environment

```bash
git clone https://github.com/bmz1/query-canvas.git
cd query-canvas
cp .env.example .env
```

Generate a persistent 32-byte encryption key and paste it into `APP_ENCRYPTION_KEY` in `.env`:

```bash
openssl rand -hex 32
```

### 2. Start PostgreSQL services

```bash
docker compose up -d
```

This starts two local containers bound strictly to `127.0.0.1`:

| Service | Address | Database | Description |
| --- | --- | --- | --- |
| `app-postgres` | `127.0.0.1:5452` | `chatdb_meta` | Connection settings, encrypted credentials, schemas, threads, saved results |
| `sample-postgres` | `127.0.0.1:5453` | `northstar_analytics` | Seeded SaaS storefront (9 tables, 2 views, 1,440 orders, read-only role `sample_ro`) |

*(Ports `5452` and `5453` are used intentionally to avoid conflicting with local Postgres installs on `5432`–`5434`.)*

### 3. Install dependencies and run

```bash
pnpm install
pnpm build
pnpm dev
```

- Web UI: `http://localhost:5180`
- Fastify API: `http://127.0.0.1:4100`

### 4. Add an AI provider and connect

1. Add your provider key under **Settings → AI Providers** or set the corresponding environment variable.
2. Select a chat model. Review **Settings → Decision model** if you want to limit which providers receive prompts.
3. Click **Load Sample Database** to explore `northstar_analytics`, or **Connect database** to register your own database.

---

## Connecting Your Own PostgreSQL Database

We recommend creating a **dedicated read-only role** on your target database:

```sql
CREATE ROLE querycanvas_ro WITH LOGIN PASSWORD 'change-me';
GRANT CONNECT ON DATABASE your_db TO querycanvas_ro;
GRANT USAGE ON SCHEMA public TO querycanvas_ro;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO querycanvas_ro;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO querycanvas_ro;
```

Then click **Connect database** in the sidebar to run the 4-step wizard (`Connect` → `Test & Privacy` → `Discover Schema` → `Ready`).

---

## Privacy & Security

| Layer | Implementation |
| --- | --- |
| **Model context** | Prompts, recent same-mode messages, curated schema, metric definitions, and result metadata can reach AI providers. The optional decision provider may differ from the chat provider. |
| **Schema-only (default)** | SQL tools share column names, types, formats, and counts. Discovery samples, result cells, and value-based statistics stay out of tool responses. |
| **Sample rows (opt-in)** | Shares up to five rows per query, column statistics, and selected values during AI drill-down. |
| **Database execution** | PostgreSQL uses AST validation and a read-only transaction. ClickHouse uses separate SQL checks and `readonly=1`. Both apply timeout and row limits. |
| **Secrets at rest** | API keys & DB passwords encrypted with **AES-256-GCM** using `APP_ENCRYPTION_KEY` |
| **Network defaults** | Postgres containers and Fastify bind to `127.0.0.1` |

Saved results and chat history are stored in the metadata database. See [SECURITY.md](./SECURITY.md) for details on provider access, local storage, and deployment.

---

## Composable A2UI v1.0 Catalog

All UI surfaces use strict **Zod v4** schemas separated into declarative component trees (`updateComponents`) and RFC 6901 JSON Pointer data models (`updateDataModel`):

- **Layout:** `Column`, `Row`, `Grid`, `Card`, `Tabs`, `Separator`
- **Data Visualization:** `Chart` (`bar`, `stacked_bar`, `horizontal_bar`, `stacked_horizontal_bar`, `line`, `area`, `stacked_area`, `pie`, `donut`, `scatter`, `composed`), `DataTable` (TanStack Table with sorting, search, pagination, CSV/JSON export), `KpiGrid`, `KpiCard` (with sparklines)
- **Rich shadcn Blocks:** `CardGrid`, `Accordion`, `Progress`, `Slider` (live client-side threshold filtering), `Timeline`, `CodeBlock`, `SqlInspector`
- **Interactive Controls & Narrative:** `FilterBar`, `SelectFilter`, `SegmentedToggle`, `SearchInput`, `Checkbox`, `RadioGroup`, `Button`, `FollowUpChips`, `Heading`, `MarkdownText`, `Badge`, `Alert`, `EmptyState`

**Example prompts to try on the sample database:**
- *"Show paid revenue by region as a pie chart"*
- *"Show monthly paid revenue by region as a stacked bar chart"*
- *"Compare monthly revenue and order count as a line chart"*
- *"Show top products as an accordion with revenue and margin"*
- *"Give me an executive dashboard overview of last month's performance"*
- *"Show subscription MRR with a threshold slider and table"*

---

## Environment Variables

Copy `.env.example` to `.env` to customize:

| Variable | Default | Purpose |
| --- | --- | --- |
| `APP_DATABASE_URL` | `postgres://chatdb:chatdb_local_dev@localhost:5452/chatdb_meta` | Local metadata Postgres URL |
| `APP_PG_PORT` | `5452` | Host port for metadata Postgres container |
| `SAMPLE_PG_PORT` | `5453` | Host port for sample analytics Postgres container |
| `SAMPLE_RO_PASSWORD` | `sample_ro_local_dev` | Password for seeded read-only role `sample_ro` |
| `SERVER_PORT` | `4100` | Fastify API port |
| `SERVER_HOST` | `127.0.0.1` | Fastify bind address |
| `CORS_ORIGIN` | `http://localhost:5180` | Allowed frontend origin |
| `APP_ENCRYPTION_KEY` | *(generate 64 hex chars)* | 32-byte AES-256-GCM key for encrypting stored credentials |
| `GEMINI_API_KEY` | *(empty)* | Optional Google Gemini API key (also configurable in UI) |
| `OPENROUTER_API_KEY` | *(empty)* | Optional OpenRouter API key (also configurable in UI) |
| `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` | *(empty)* | Optional OpenAI or Anthropic key |
| `DEFAULT_PROVIDER` | `openrouter` | Default chat provider (`openrouter`, `gemini`, `openai`, or `anthropic`) |
| `DECISION_PROVIDER` | `auto` | Optional routing and visualization provider (`auto`, `gemini`, `openrouter`, or `none`). Saved settings take precedence. |
| `DEFAULT_GEMINI_MODEL` | `gemini-3-flash-preview` | Default Gemini model |
| `DEFAULT_OPENROUTER_MODEL` | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | Default OpenRouter model |
| `SQL_STATEMENT_TIMEOUT_MS` | `10000` | Per-query timeout (ms) |
| `SQL_MAX_ROWS` | `1000` | Maximum rows returned per query |

---

## Project Structure

```text
query-canvas/
├── apps/
│   ├── server/                 # Fastify 5, Effect v4 runtime/repositories/workflows, TanStack AI, SSE & vault
│   └── web/                    # React 19, Vite 6, Tailwind CSS v4, shadcn/ui, TanStack Router & Table
├── packages/
│   ├── a2ui-catalog/           # A2UI v1.0 Zod v4 schemas, pointer helpers, validator & composer
│   └── db-core/                # PostgreSQL and ClickHouse execution, SQL checks, schema discovery
├── docker/
│   └── sample-seed/01_init.sql # Sample Northstar SaaS analytics schema & seed data
├── docker-compose.yml          # Local metadata + sample PostgreSQL 17 services
└── .github/workflows/ci.yml    # Build, typecheck, and unit test workflow
```

## Scripts & Shortcuts

| Command | Description |
| --- | --- |
| `pnpm dev` | Run Fastify (`:4100`) and Vite (`:5180`) in parallel |
| `pnpm build` | Build all workspace packages |
| `pnpm typecheck` | Typecheck all packages |
| `pnpm test` | Run all workspace tests after `pnpm build` |
| `pnpm --filter @chat-with-db/server test` | Run server tests with Vitest 5.1.2 and `@effect/vitest` 4.2.1 |
| `pnpm --filter @chat-with-db/web test` | Run frontend tests with Vitest |
| `pnpm db:up` / `db:down` / `db:reset` | Start, stop, or reset Docker Compose Postgres services |

CI runs the PostgreSQL integration test against an isolated service. To run it locally, set `QUERYCANVAS_TEST_DATABASE_URL` to a disposable PostgreSQL database before running `pnpm test`. The test creates and removes its own schema, exercises Fastify and the Effect runtime, and stubs model decisions. Without this variable, the integration test is skipped.

The shared packages use the Node.js test runner on compiled files. Rebuild after changing either package.

- `⌘K` / `Ctrl+K` — Open command palette
- `⌘⇧O` / `Ctrl+Shift+O` — New chat
- `@table_name` — Mention a discovered table inline in your prompt

---

## Contributing & License

Contributions are welcome — see [CONTRIBUTING.md](./CONTRIBUTING.md) to get started.

Released under the [MIT License](./LICENSE).
