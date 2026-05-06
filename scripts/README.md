# scripts/ — manual smoke harness

These are **manual** scripts that hit real Stripe (test mode). They are NOT
in `npm test` or CI — they require live `rk_test_…` / `sk_test_…` keys.

The vitest suite (`npm test`) and Playwright e2e (`npm run test:e2e`) are the
fully-automated layers. These four scripts are the "did it actually work
against real api.stripe.com?" backstop, run by hand pre-launch or after any
significant change to `StripeClient`, the probe, or any detector.

## Setup (once per session)

```bash
# Stash test-mode keys outside the repo, mode 600
umask 077
printf '%s' "rk_test_..." > /tmp/.dc-stripe-rk
printf '%s' "sk_test_..." > /tmp/.dc-stripe-sk
chmod 600 /tmp/.dc-stripe-rk /tmp/.dc-stripe-sk
```

## Running

```bash
# 1. Read-only sanity check (5 sec; safe even on accounts with real data)
npm run smoke:stripe-readonly

# 2. Seed the sandbox (writes ~10 customers, subs, invoices, webhook endpoints)
#    Only run on a throwaway sandbox account. Currently best-effort idempotent;
#    re-running adds more state.
npm run smoke:stripe-seed

# 3. Full end-to-end runScan against the seeded sandbox
npm run smoke:stripe-real
```

## What `smoke:stripe-real` validates

The whole pipeline against real Stripe:

- `probeRestrictedKey` accepts the key + identifies read scopes
- `Authorization: Bearer rk_test_…` works
- All 4 paginated list endpoints decode real responses
- `runScan` orchestration runs all 7 detectors against real data
- `D1` (silent webhooks), `D3` (sub-state mismatch), `D5` (ghost customer),
  `D7` (period drift) fire on planted disagreements
- Total leakage rollup de-duplicates correctly

Last successful run (2026-05-06): **18 findings in 2746ms**, exactly matching
the planted CSV-vs-Stripe disagreements.

## Known gaps (seeding limitations, NOT code bugs)

- **D6 stuck-dunning** doesn't fire because `pm_card_chargeCustomerFail`
  produces `status=incomplete` (sub never paid first invoice). Real
  `past_due` requires Stripe Test Clocks to simulate a renewal failure
  on a previously-active sub.
- **D4 plan-drift** runs but auto-derive needs ≥3 samples + ≥70% modal
  share AND a CSV row with mismatched plan_code. Current seed doesn't
  force this combination.
- **D2 webhook-delivery** runs but needs failed delivery history on the
  webhook endpoints. Fresh endpoints have none.

## Cleanup

```bash
rm -f /tmp/.dc-stripe-rk /tmp/.dc-stripe-sk
# Manifest + findings are non-sensitive (object IDs only) but feel free:
rm -f /tmp/.dc-seed-manifest.json /tmp/.dc-smoke-findings.json
```
