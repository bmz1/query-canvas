# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in **QueryCanvas**, please do **not** open a public GitHub issue with exploit details.

Instead, report it privately via GitHub Security Advisories on this repository (`Security → Advisories → Report a vulnerability`). Include reproduction steps, affected files or endpoints, and potential impact. We will acknowledge reports promptly and coordinate a fix before public disclosure.

## What AI providers receive

The chat provider can receive prompts, recent messages from the same privacy mode, curated schema details (including comments and enum labels), metric definitions, and query metadata. Legacy messages without a recorded privacy mode stay out of model history. Review prompts, descriptions, and metric SQL for sensitive information before sharing them.

The optional decision model can receive prompts and result metadata for routing and visualization. In `auto` mode it uses an available Gemini key first, then OpenRouter, independently of the chat provider. Select **Off** under **Settings → Decision model** to disable these calls. Saved settings override `DECISION_PROVIDER`.

- **Schema-only (default)** keeps discovery samples, query rows, value-based statistics, and database error text out of SQL tool responses. Column names, types, formats, null and distinct counts, table names, row counts, timing, and truncation status can be shared. AI drill-down on a selected value is disabled.
- **Sample rows** allows the model to receive up to five rows per executed query, column statistics, and query error details. AI drill-down can also send selected values. Switching modes does not retract data already sent.

## Database access and local storage

Schema curation limits the schema shown to the model. Database grants determine which data a query can read. PostgreSQL uses `pgsql-ast-parser` and `BEGIN READ ONLY`. ClickHouse uses its own SQL checks and `readonly=1`. Both apply timeouts and result limits.

The server encrypts saved database passwords and provider keys with AES-256-GCM using `APP_ENCRYPTION_KEY`. That encryption does not cover metadata such as profiles, messages, query logs, SQL, or saved result rows. Restrict access to the metadata database and its backups. The bundled PostgreSQL services and Fastify bind to loopback by default.

## Deployment Recommendations

- Never commit `.env` files or API keys to version control.
- Set a persistent 32-byte hex `APP_ENCRYPTION_KEY` in `.env` (`openssl rand -hex 32`).
- Always connect QueryCanvas using a **dedicated read-only database role** with access scoped strictly to the schemas/tables you want to query.
- If running outside localhost, place QueryCanvas behind an authenticated reverse proxy, configure `CORS_ORIGIN`, and enable TLS (`sslMode: require` or `verify-full`) on database connections.
