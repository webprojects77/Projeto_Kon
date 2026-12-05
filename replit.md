# Kon Security

Painel e bot de moderação para reduzir links indesejados, golpes e violações configuradas em servidores Discord.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 5000)
- `pnpm --filter @workspace/kon-security run dev` — run the Kon dashboard
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- Required env: `DATABASE_URL`, `DISCORD_BOT_TOKEN`, `DISCORD_CLIENT_SECRET`, `SESSION_SECRET`

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

- `artifacts/api-server/src/lib/kon-bot.ts` — Discord gateway client and slash commands
- `artifacts/api-server/src/lib/kon-moderation.ts` — message checks and moderation actions
- `artifacts/api-server/src/lib/kon-auth.ts` — Discord OAuth and dashboard sessions
- `artifacts/api-server/src/routes/kon.ts` — dashboard API routes
- `artifacts/kon-security/src/` — Portuguese web dashboard
- `lib/db/src/schema/kon.ts` — per-server settings, incidents, and dashboard sessions
- `lib/api-spec/openapi.yaml` — API contract source of truth

## Architecture decisions

- The bot gateway uses `DISCORD_BOT_TOKEN`; dashboard login is a separate Discord OAuth flow using `DISCORD_CLIENT_SECRET`.
- OAuth sessions are server-side and signed by `SESSION_SECRET`; Discord access tokens are not retained.
- Trusted domains help classify suspicious links but never authorize ordinary members to post links.
- The bot needs Message Content Intent enabled in the Discord Developer Portal for message filters.
- Moderation records are stored by occurrence; the bot does not archive all server conversations.

## Product

- Discord bot with link, scam-signal, configured word, and emoji-count rules.
- Slash commands for warnings, timeouts, bans, kicks, purges, logs, and configuration.
- Per-server dashboard for settings, incidents, status, and private moderation-log setup.
- Automatic actions are configurable; scam indicators do not claim certainty or automatically ban members.

## User preferences

_Populate as you build — explicit user instructions worth remembering across sessions._

## Gotchas

- Add the current callback shown in the dashboard to the Discord application's OAuth2 Redirects.
- Configure a private text channel for logs; it must be hidden from `@everyone` and allow the bot to send embeds.
- Run API code generation after changing `lib/api-spec/openapi.yaml`.

## KON rebuild checkpoint

- Task #5 is complete: 23 legacy global slash commands were removed; ten working general commands are registered in the two connected servers.
- Task #6 is complete: additive Drizzle changes are applied to the development database, existing incident history remains, and config revisions, audit events, feature permissions, and bot status heartbeat are wired through the API.
- Latest verification: full workspace typecheck passed; API `/api/kon/status` reported the bot online in two servers after restart.
- Next work: Task #7 (moderation, reports, member history, and searchable/exportable audit records).
- Do not publish until Task #12 validates an always-on bot hosting option.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
