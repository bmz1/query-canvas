# Contributing to QueryCanvas

Thank you for your interest in contributing! QueryCanvas is an open-source, local-first PostgreSQL analytics workbench built with **TypeScript**, **React 19**, **shadcn/ui**, **TanStack AI**, **Google A2UI v1.0**, **Fastify**, and **PostgreSQL 17**.

## Prerequisites

- **Node.js** `>= 22.0.0`
- **pnpm** `12.30.1` (`corepack enable`)
- **Docker** (for the local metadata and sample PostgreSQL databases)

## Local Setup

```bash
git clone https://github.com/bmz1/query-canvas.git
cd query-canvas
cp .env.example .env
# Generate a local 32-byte encryption key and paste it into APP_ENCRYPTION_KEY in .env
openssl rand -hex 32
docker compose up -d
pnpm install
pnpm dev
```

- Web app: `http://localhost:5180`
- Fastify API: `http://127.0.0.1:4100`
- Metadata Postgres: `127.0.0.1:5452` (`chatdb_meta`)
- Sample Postgres: `127.0.0.1:5453` (`northstar_analytics`)

## Monorepo Layout

- `packages/a2ui-catalog` — A2UI v1.0 Zod schemas, RFC 6901 JSON Pointer helpers, graph validator, and deterministic surface composer.
- `packages/db-core` — PostgreSQL pool manager, AST read-only SQL guard, schema introspector, and column stats profiler.
- `apps/server` — Fastify API, AES-256-GCM vault, SSE streaming runtime, and TanStack AI agent loop.
- `apps/web` — React 19 + Vite + Tailwind CSS v4 + shadcn/ui + TanStack Router/Table workbench.

## Checks Before Opening a PR

```bash
pnpm build
pnpm typecheck
pnpm test
```

## Guidelines

- Keep **Zod v4** schemas strict and compatible with TanStack AI's `~standard.jsonSchema` tool definitions.
- Preserve **Schema-only** privacy guarantees — never leak raw query rows into LLM prompts or tool outputs when `privacy_mode === 'schema_only'`.
- Keep changes focused and add unit tests in `packages/a2ui-catalog/src/*.test.ts` or `packages/db-core/src/*.test.ts` for schema, composer, or SQL-guard changes.
- Never commit `.env` files, real API keys, or build artifacts.

## License

By contributing, you agree that your contributions will be licensed under the [MIT License](./LICENSE).
