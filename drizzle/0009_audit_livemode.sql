-- 0009_audit_livemode.sql — V1.7 one-free-LIVE-audit gate
-- Adds a nullable boolean on `audits` recording the Stripe key mode at intake
-- (derived from the rk_live_/rk_test_ prefix). The "one free live audit per
-- Stripe account" gate matches `livemode = true`; NULL (pre-V1.7 / unknown)
-- and false (test-mode) never trip it. Applied via `npm run db:push` (session
-- pooler). Backfill: none — existing rows stay NULL and never gate anyone.

ALTER TABLE audits
  ADD COLUMN IF NOT EXISTS livemode boolean;
