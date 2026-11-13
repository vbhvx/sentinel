# Sentinel

A portfolio risk management and analytics engine. You give it holdings (CSV, a form, or a daily API push); it measures exposure (gross, net, leverage, by asset class, sector, region, currency and side), concentration (top-N weights, HHI, effective N), and drawdown from the previous peak on a flow-adjusted index. It checks the numbers against limits you set, raises alerts with the contributing positions, and keeps a time series so trends are visible.

**Everything is a simulation.** Fictional instruments, generated prices, virtual funds. Billing, email, OAuth and webhook delivery are simulated; nothing connects to a broker, moves money or gives advice. The footer says "simulation; not advice" on every page.

## Stack and deviations from SYSTEM_ARCH.md
- Next.js 15 (App Router), React 19, TypeScript, Tailwind 4, Postgres (`pg`), Zod, Argon2id, own TOTP (`otpauth`).
- **One TypeScript service instead of Next.js plus a Python FastAPI risk service.** The metric engine is pure TypeScript in `src/risk` (no I/O), covered by hand-computed and property tests. The Postgres-backed queue (`FOR UPDATE SKIP LOCKED`, per-portfolio date order) and the outbox run in the same codebase and can run in `npm run worker`.
- One database schema with `workspace_id` in every query instead of the `app`/`risk` split with row-level security. Tenant isolation is tested.
- No Redis, R2, Stripe, Resend, Sentry or price provider: rate limits are in-process token buckets, mail goes to `/dev/mail`, billing is a local simulation, prices come from the snapshot (last known price within the stale limit otherwise). Webhooks are signed and retried on the specified schedule, but the transport is a local simulation (hosts containing `fail` or `timeout` exercise the retry path).
- Charts are small server-rendered SVG with a table view.

## Run
```
createdb sentinel
cp .env.example .env            # optional; never commit real values
npm ci
DATABASE_URL=postgresql://$(whoami)@localhost:5432/sentinel npm run db:migrate
DATABASE_URL=... npm run seed   # optional demo account: demo@sentinel.test / Demo-sentinel-passphrase-2027
DATABASE_URL=... npm run dev    # http://localhost:3000   (or npm run build && npm start)
DATABASE_URL=... npm run worker # optional: drains the queue and outbox every 5 s, runs sweeps
```
Mail (verification, reset, codes, alerts) lands in the dev mailbox at `/dev/mail`. Google and GitHub sign-in open simulated provider screens (authorisation code with PKCE) while `DEV_MAILBOX=1`.

## Checks
```
npm run typecheck && npm run lint
DATABASE_URL=postgresql://$(whoami)@localhost:5432/build_sentinel npm test   # the suite drops and rebuilds the public schema; the name must start with build_ or end in _test
npm run build
# against a production build (npm start) with DEV_MAILBOX=1 and a migrated, seeded database:
BASE_URL=http://localhost:3000 DATABASE_URL=... npm run e2e    # Chromium walk-through of the whole flow, desktop and 390 px
BASE_URL=http://localhost:3000 npm run a11y                    # axe-core on every page, desktop and phone
```
`PLAYWRIGHT_CHROMIUM=/path/to/chrome` overrides the browser both scripts launch.

## Environment (see `.env.example`)
`DATABASE_URL`, `APP_URL`, `SECRET_KEY` and `INTERNAL_JOB_TOKEN` (32+ characters; in production an unset or short value stops the server at start, outside production `SECRET_KEY` falls back to a dev key), `DEV_MAILBOX`, `TRUSTED_PROXY_HOPS` (X-Forwarded-For is ignored unless you say how many proxies you control), `WEBHOOK_ALLOW_PRIVATE` (default 0: private, loopback and link-local webhook targets are refused).

## Layout
`src/risk` pure metric engine (exposure, concentration, drawdown, VaR, limits, what-if, treemap) and sample data. `src/server` identity, workspaces, portfolios, snapshots, pipeline and queue, limits and alert state machine, outbox dispatcher, webhooks, billing, audit, REST helpers. `src/app` pages and routes (`/v1/*` REST, `/api/internal/worker`). `db/migrations` schema. `tests` Vitest and fast-check. `docs/USER_FLOW.md` the flow as built. The metric formulas, with the worked examples that are the unit-test fixtures, are on the `/docs/metrics` page.

## Security notes
Every API route declares a permission through `route(handler, { perm, scope })`; `tests/server/routes.test.ts` walks every `route.ts` and checks anonymous, bad-key, per-scope and per-role behaviour. Cookie-authenticated writes need a same-origin `Origin`. Sessions, email tokens and API keys are stored hashed; sessions can be revoked. Destructive and data-exporting actions ask for the password again.
