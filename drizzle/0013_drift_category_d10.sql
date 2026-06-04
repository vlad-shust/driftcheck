-- 0013: add D10 (uncollected subscription — past-due / unpaid) to the
-- drift_category enum. Key-only detector (no CSV); the Stripe-only sibling of
-- D6 (dunning drift).
--
-- Postgres can't add enum values inside a multi-statement transaction in older
-- versions, and ADD VALUE is not transactional alongside other DDL. Run on its
-- own. IF NOT EXISTS makes this idempotent / re-runnable.
--
-- Apply on the session pooler (5432), same as prior migrations:
--   DRIZZLE_DATABASE_URL=postgres://...:5432/... psql -f drizzle/0013_drift_category_d10.sql
-- or paste into the Supabase SQL editor. MUST be applied before any audit can
-- persist a D10 finding, or the insert fails the enum check.

ALTER TYPE "public"."drift_category" ADD VALUE IF NOT EXISTS 'D10';
