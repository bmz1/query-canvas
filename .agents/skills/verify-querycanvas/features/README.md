# QueryCanvas Feature Map

Maintained verification index for QueryCanvas. When verifying a change or proving app health, cover every entry point listed for the affected feature — driving one convenient path is incomplete when the map lists others.

| Feature | Primary Route / Surface | Preconditions | Doc |
| --- | --- | --- | --- |
| Schema Drawer | Right drawer → `Schema` (from `/` or `/t/$threadId`) | Connected DB (e.g., `Northstar Cloud (Sample)`) | [`schema-drawer.md`](./schema-drawer.md) |
| SQL & Metrics | Right drawer → `SQL` and `Metrics` tabs | Connected DB | [`sql-and-metrics.md`](./sql-and-metrics.md) |
| Chart Gallery | `/gallery` (via sidebar `Gallery`) | At least 1 pinned surface for card/refresh checks | [`chart-gallery.md`](./chart-gallery.md) |
| Settings & Providers | `AI Providers` modal + composer model/privacy controls | API server healthy | [`settings-and-providers.md`](./settings-and-providers.md) |
| Chat & Connections | `/` welcome view, `/t/$threadId`, `Canvas` / `A2UI` tabs | Live chat requires ≥1 configured AI provider key | [`chat-and-connections.md`](./chat-and-connections.md) |

## Feature File Conventions

Each feature doc uses four H2 sections:
1. `## Sub-features`
2. `## How to get to it (user POV)`
3. `## Driving it with browser + HTTP checks`
4. `## Gotchas`

If seed data lacks a precondition required by a journey, report the journey as failed and document the reason in that feature's `## Gotchas` — never weaken the journey to pass.
