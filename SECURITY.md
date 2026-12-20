# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in **QueryCanvas**, please do **not** open a public GitHub issue with exploit details.

Instead, report it privately via GitHub Security Advisories on this repository (`Security → Advisories → Report a vulnerability`). Include reproduction steps, affected files or endpoints, and potential impact. We will acknowledge reports promptly and coordinate a fix before public disclosure.

## Security Model & Local-First Guardrails

QueryCanvas is designed to keep your credentials and database rows local:

- **Read-Only SQL Enforcement:** Every agent query is parsed with `pgsql-ast-parser` to ensure a single `SELECT`/`WITH` statement (blocking DML, DDL, multi-statement injection, write CTEs, `SELECT INTO`, `FOR UPDATE`, and dangerous Postgres functions), then executed inside a `BEGIN READ ONLY` transaction with configurable `SQL_STATEMENT_TIMEOUT_MS` and `SQL_MAX_ROWS` limits.
- **Schema-Only Privacy Mode (Default):** In `schema_only` mode, raw PostgreSQL rows never enter the LLM prompt or tool results. Rows are injected directly by the local Fastify server into the A2UI `updateDataModel` payload streamed to your browser.
- **Encryption at Rest:** Database passwords and LLM API keys saved through the UI are encrypted locally in the metadata database using **AES-256-GCM** with `APP_ENCRYPTION_KEY`.
- **Loopback Binding:** Docker Compose Postgres services and the Fastify server bind to `127.0.0.1` by default.
- **No Unsanctioned OAuth Proxying:** QueryCanvas connects only via official API keys (OpenRouter and Google Gemini API).

## Deployment Recommendations

- Never commit `.env` files or API keys to version control.
- Set a persistent 32-byte hex `APP_ENCRYPTION_KEY` in `.env` (`openssl rand -hex 32`).
- Always connect QueryCanvas using a **dedicated read-only PostgreSQL role** with access scoped strictly to the schemas/tables you want to query.
- If running outside localhost, place QueryCanvas behind an authenticated reverse proxy, configure `CORS_ORIGIN`, and enable TLS (`sslMode: require` or `verify-full`) on database connections.
