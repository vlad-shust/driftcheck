# stripe-truth

Datadog for Stripe — a $29/mo SaaS that detects when a SaaS company's app
database drifts out of sync with Stripe (webhook silent failures, dunning
mismatches, plan/proration drift, customer-existence drift, trial drift).

The free **Stripe Leak Audit** PDF is the lead magnet; the **$29/mo
continuous monitor** is the conversion.

Build plan + locked decisions live in
[Drive folder `Stripe-truth`](https://drive.google.com/drive/folders/14YWPwtaht0a-VMGOHJw6UzuRAxs4WEMO)
— `INDEX.md` is the always-open-first entry point.

## D1 status

| Component | Status |
|---|---|
| Next.js 16 + TS strict + branded types | ✅ |
| Drizzle 10-table schema + migration | ✅ generated SQL at `drizzle/0000_initial.sql` |
| libsodium sealed_box encryption | ✅ tests pass |
| CSV parser (fixed schema, malformed gate) | ✅ 11 tests pass; 200-row fixture at `tests/fixtures/sample-app-db.csv` |
| Stripe restricted-key probe (3 reads) | ✅ 10 tests pass |
| In-memory token-bucket rate limiter | ✅ 5 tests pass |
| `loggerSafe()` redactor | ✅ 13 tests pass |
| Landing v0 at `/` | ✅ |
| `POST /api/audit` intake | ✅ 10 unit tests pass; needs `.env.local` for end-to-end |
| `GET /api/healthz` | ✅ |
| Inngest stub `audit.run.requested` | ✅ no-op handler |
| Supabase Storage adapter (with local-fs fallback) | ✅ |

## Setup

```bash
cp .env.example .env.local
# Fill in: DATABASE_URL, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
# LIBSODIUM_RECIPIENT_PUBLIC_KEY, LIBSODIUM_RECIPIENT_SECRET_KEY,
# STRIPE_API_VERSION, RESEND_API_KEY (DNS records first!).

npm i
npm run gen-keypair       # paste output into .env.local
npm run db:generate       # regenerate migrations from schema (already done for D1)
npm run db:push           # apply schema to your Supabase
npm run seed              # insert a dev workspace row
```

## Run

```bash
npm run dev               # Next.js + Turbopack on :3000
npm run typecheck         # tsc --noEmit
npm test                  # vitest run
```

## Verify D1 end-to-end (after keys are set)

```bash
curl -s http://localhost:3000/api/healthz
# { "ok": true, "ts": "..." }

curl -X POST http://localhost:3000/api/audit \
  -F email=you@example.com \
  -F stripeKey=rk_test_... \
  -F csv=@tests/fixtures/sample-app-db.csv
# 202 { ok: true, workspaceId, auditId, auditRunId, csvRowCount: 200 }
```

Server log will show:
- `[intake] got both` with workspace/audit ids and CSV row count.
- `[storage] ...` warning if the local-fs fallback is used (no Supabase).
- `[inngest] audit.run.requested received` from the no-op handler (D5 replaces this with the real `runScan`).

## Architecture

10 tables (see `src/lib/db/schema.ts`), 7 drift detector categories
(D1–D7, run order pinned at `D2 → D5 → D3 → D6 → D7 → D4 → D1`),
single-tier $29/mo pricing with a 14-day trial. Full architecture in Drive
`MASTER-BUILD-PLAN-2026-04-25-part-3a-of-4.md` (§7).

## What's next

- **D2 (tomorrow):** detectors D1, D2, D3 (webhook silent-fail / delivery /
  sub state mismatch). Stripe paginator with `bottleneck`. Vitest fixtures
  with seeded drift.
- **D3:** D4–D7 detectors + PDF v0 (Playwright + jammy Docker).
- **D4:** magic-link auth + external smoke test.
- **D5 HARD KILL @ 1900:** $29 checkout + dashboard + Inngest cron.
- **D8 soft launch.**

## License

UNLICENSED — proprietary, all rights reserved.
