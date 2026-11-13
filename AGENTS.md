<!-- senior-loop -->
# Sentinel
A portfolio risk management and analytics engine.

## Stack
Next.js, React, PostgreSQL (`pg`), Tailwind CSS, TypeScript, Zod, Vitest

## Run locally
```bash
npm install
cp -n .env.example .env   # then fill it in
createdb sentinel
export DATABASE_URL=postgresql://$(whoami)@localhost:5432/sentinel
npm run db:migrate
npm run seed
npm run dev
npm run worker   # separate terminal
```

## Check your work
```bash
createdb build_sentinel   # once; scratch database for tests only
DATABASE_URL=postgresql://localhost:5432/build_sentinel npm test
npm run typecheck
npm run lint
# focused: e2e
```
Tests can wipe data. Keep `build_sentinel` for tests only and never run them against your dev database (the one you may have exported above).

## Layout
- `db/`
- `scripts/`
- `src/`: app, components, lib, risk, server
- `tests/`: risk, server, stubs

## Rules
- Before writing code, explain your plan in plain English and wait for my OK.
- Make small changes: one slice a user can do end to end, readable in about two minutes.
- Never delete or rewrite files I did not mention.
- No new libraries, and no changes to stored data shapes, without asking.
- If the same bug survives two fixes, stop and tell me what you learned so I can restart clean.
- Money and quantities are stored as integer minor units (`amount_cents`) and exact decimals (`cash`, `price`, `price_used`). Keep each column's type and never do this math in floating point.
- In your summary, point me to every changed line that touches money, deletes or reshapes data, controls access, or sends data outside the app.

## Done means
Tests and typecheck pass where the project has them, and I have opened the page and seen it work.
