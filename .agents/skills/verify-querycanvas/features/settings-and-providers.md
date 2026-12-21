# Settings & Providers

## Sub-features

- `AI Providers` modal with sections: `General`, `OpenRouter`, `OpenAI`, `Anthropic`, `Gemini`, `Appearance`, `Decision model`, `Privacy & SQL`.
- Live/cached model discovery across all 4 providers (`/api/models/{openrouter,gemini,openai,anthropic}`).
- Composer `ModelSelectorPopover` with search and filter pills (`Tools`, `Free`, `All`, `API keys`).
- Light/dark theme toggle.
- Connection privacy toggle (`Schema-only` vs `Sample rows`).

## How to get to it (user POV)

Click **AI Providers** at the bottom of the left sidebar to open Settings, or click the model picker / `Schema-only` pill inside the chat composer. Use the moon/sun icon next to **AI Providers** to toggle theme.

## Driving it with browser + HTTP checks

- Click **AI Providers** and verify the dialog opens with all 8 nav sections.
- Check each provider tab (`OpenRouter`, `OpenAI`, `Anthropic`, `Gemini`) and confirm default model selectors load cleanly with `GET /api/models/*` returning HTTP `200`.
- Verify Effect `Cache` behavior: repeat `GET /api/models/openrouter` in the server log or network timing — cached responses should complete in a few milliseconds after the initial live fetch.
- Close via **Close settings** without overwriting saved API keys.
- Open the composer model picker and confirm model list and search input render cleanly.
- Toggle theme via `button[aria-label="Toggle theme"]`, confirm visual theme switches, and toggle back to restore.
- Never save or clear real provider API keys during verification.

## Gotchas

- Unconfigured providers return `source: "fallback"` with curated models (still HTTP `200`), not an error.
- `SettingsModal` displays masked hints only (`has<Provider>Key` booleans); never log or commit raw API keys from `.env`.
- Changing `Schema-only` to `Sample rows` updates the connection row in Postgres via `PATCH /api/connections/:id` — restore `schema_only` if you toggle it.
