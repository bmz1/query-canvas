# QueryCanvas

**Local-first, privacy-respecting conversational PostgreSQL workbench built with React 19, shadcn/ui, TanStack AI, Google's A2UI v1.0 wire protocol, and Fastify.**

Connect any PostgreSQL database, discover tables and relationships automatically, and ask questions in plain English. QueryCanvas executes validated read-only SQL locally and streams composable, interactive **shadcn/ui** components — from a single KPI card or pie chart to stacked multi-series dashboards — without leaking your raw rows to cloud LLMs.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js >= 22](https://img.shields.io/badge/Node-%3E%3D22-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![PostgreSQL 17](https://img.shields.io/badge/PostgreSQL-17-4169E1?logo=postgresql&logoColor=white)](https://www.postgresql.org)
[![A2UI v1.0](https://img.shields.io/badge/Protocol-A2UI%20v1.0-6366f1)](#composable-a2ui-v10-catalog)
[![CI](https://github.com/bmz1/query-canvas/actions/workflows/ci.yml/badge.svg)](https://github.com/bmz1/query-canvas/actions/workflows/ci.yml)

---

## Features

- **Calm, world-class chat UI** — Centered welcome composer, thread persistence on refreshable `/t/:threadId` routes via TanStack Router, quiet `ChainOfThought` reasoning traces, live side-by-side **Canvas** drawer, Schema explorer, SQL editor, A2UI **Protocol** frame inspector, and `⌘K` command palette.
- **Zero-flicker streaming lifecycle** — A2UI frames (`createSurface` → `updateComponents` → `updateDataModel`) batch cleanly into a single mounted surface. Memoized `A2uiSurfaceView`, charts, and tables stay untouched while reasoning and prose finish streaming.
- **Composable Generative UI (30 A2UI v1.0 components)** — Renders *only* what you ask for: a single chart, KPI card, DataTable, card grid, accordion, progress bars, live threshold slider, or a full multi-panel dashboard on demand.
- **Rich charting (11 chart types)** — `bar`, `stacked_bar`, `horizontal_bar`, `stacked_horizontal_bar`, `line`, `area`, `stacked_area`, `pie`, `donut`, `scatter`, and `composed`. Includes automatic dual Y-axis scaling, automatic long-form-to-wide pivoting for stacked breakdowns (e.g. `month, region, revenue_usd`), slice percentage labels, and stacked hover totals.
- **Schema-only privacy boundary** — Raw Postgres rows stay local by default. The Fastify backend injects query results directly into A2UI `updateDataModel` over SSE while sending only schema metadata and column stats to your LLM.
- **Defense-in-depth read-only SQL** — Every query passes AST validation (`pgsql-ast-parser`) before running inside a `BEGIN READ ONLY` transaction with `statement_timeout` and row-cap guardrails.
- **4-step PostgreSQL registration wizard** — Paste a `postgres://` URI or enter credentials, audit role read-only privileges, discover tables/views/columns/FKs/enums/comments, and curate what enters LLM context.
- **Live OpenRouter & Gemini model pickers** — Fetches live models from OpenRouter and Google Gemini APIs (including free-tier models), remembers your selection locally, and encrypts saved API keys and DB passwords at rest with **AES-256-GCM**.
- **Zero-token refresh & pinned artifacts** — Pin any generated A2UI surface and re-run its underlying SQL live against PostgreSQL with zero LLM tokens.

---

## Architecture

```mermaid
flowchart LR
  User["Browser (React 19 + shadcn/ui)"] -->|POST /api/chat/:id/stream| Server["Fastify Server + TanStack AI"]
  Server -->|schema + tool defs only| LLM["OpenRouter / Gemini API"]
  LLM -->|execute_readonly_sql| Guard["AST SQL Guard (pgsql-ast-parser)"]
  Guard -->|BEGIN READ ONLY| PG["Target PostgreSQL"]
  PG -->|rows kept local| Composer["A2UI v1.0 Composer (Zod v4)"]
  Composer -->|SSE: createSurface / updateComponents / updateDataModel| User
  Server -.->|AES-256-GCM encrypted creds & history| MetaPG["App Metadata Postgres"]
```

1. The user sends a prompt from the thread UI (`/t/:threadId`).
2. **TanStack AI** (`chat()` + `toolDefinition().server()`) runs the agent loop over OpenRouter or Google Gemini with `inspect_schema` and `execute_readonly_sql`.
3. `execute_readonly_sql` validates a single read-only `SELECT`/`WITH` query via `pgsql-ast-parser` and runs it inside a read-only PostgreSQL transaction.
4. The server builds a validated **A2UI v1.0** component graph (`packages/a2ui-catalog`), injects the real query rows locally into `updateDataModel`, and streams SSE events straight to the browser.
5. In **Schema-only** mode, raw rows never enter LLM context.
6. The client batches A2UI frames once, mounts the memoized shadcn/ui surface (`A2uiSurfaceView`), and reconciles server IDs in place on `done` without unmounting or re-animating charts.

---

## Quick Start

### Prerequisites

- **Node.js** `>= 22.0.0`
- **pnpm** `12.30.1` (`corepack enable`)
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
| `app-postgres` | `127.0.0.1:5452` | `chatdb_meta` | Encrypted connections, schemas, threads, saved A2UI surfaces |
| `sample-postgres` | `127.0.0.1:5453` | `northstar_analytics` | Seeded SaaS storefront (9 tables, 2 views, 1,440 orders, read-only role `sample_ro`) |

*(Ports `5452` and `5453` are used intentionally to avoid conflicting with local Postgres installs on `5432`–`5434`.)*

### 3. Install dependencies and run

```bash
pnpm install
pnpm dev
```

- Web UI: `http://localhost:5180`
- Fastify API: `http://127.0.0.1:4100`

### 4. Add an AI provider and connect

1. Open **AI Providers** in the bottom-left sidebar (or set `OPENROUTER_API_KEY` / `GEMINI_API_KEY` in `.env`).
2. Pick any model from the live OpenRouter or Gemini dropdowns (default OpenRouter free model: `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`).
3. Click **Load Sample Database** to start exploring `northstar_analytics` immediately, or **Connect Postgres** to register your own database.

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

Then click **Connect Postgres** in the sidebar to run the 4-step wizard (`Connect` → `Test & Privacy` → `Discover Schema` → `Ready`).

---

## Privacy & Security

| Layer | Implementation |
| --- | --- |
| **LLM data boundary** | `schema_only` (default): real rows never sent to OpenRouter/Gemini; optional `sample_rows` shares up to 5 rows |
| **SQL AST validation** | `pgsql-ast-parser` enforces single `SELECT`/`WITH`, blocks DML/DDL, write CTEs, `SELECT INTO`, `FOR UPDATE`, multi-statements, and dangerous Postgres functions |
| **Database execution** | `BEGIN READ ONLY`, configurable `SQL_STATEMENT_TIMEOUT_MS` (default `10000ms`), and `SQL_MAX_ROWS` (default `1000`) |
| **Secrets at rest** | API keys & DB passwords encrypted with **AES-256-GCM** using `APP_ENCRYPTION_KEY` |
| **Network defaults** | Postgres containers and Fastify bind to `127.0.0.1` |

See [SECURITY.md](./SECURITY.md) for deployment recommendations and vulnerability reporting.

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
| `DEFAULT_PROVIDER` | `openrouter` | Default provider (`openrouter` or `gemini`) |
| `DEFAULT_GEMINI_MODEL` | `gemini-3-flash-preview` | Default Gemini model |
| `DEFAULT_OPENROUTER_MODEL` | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | Default OpenRouter model |
| `SQL_STATEMENT_TIMEOUT_MS` | `10000` | Per-query Postgres statement timeout (ms) |
| `SQL_MAX_ROWS` | `1000` | Maximum rows returned per query |

---

## Project Structure

```text
query-canvas/
├── apps/
│   ├── server/                 # Fastify 5 API, AES-256-GCM vault, TanStack AI agent loop & SSE
│   └── web/                    # React 19, Vite 6, Tailwind CSS v4, shadcn/ui, TanStack Router & Table
├── packages/
│   ├── a2ui-catalog/           # A2UI v1.0 Zod v4 schemas, pointer helpers, validator & composer
│   └── db-core/                # Postgres pool manager, AST SQL guard, introspector & profiler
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
| `pnpm test` | Run A2UI catalog & SQL security guard unit tests |
| `pnpm db:up` / `db:down` / `db:reset` | Start, stop, or reset Docker Compose Postgres services |

- `⌘K` / `Ctrl+K` — Open command palette
- `⌘⇧O` / `Ctrl+Shift+O` — New chat
- `@table_name` — Mention a discovered table inline in your prompt

---

## Contributing & License

Contributions are welcome — see [CONTRIBUTING.md](./CONTRIBUTING.md) to get started.

Released under the [MIT License](./LICENSE).
