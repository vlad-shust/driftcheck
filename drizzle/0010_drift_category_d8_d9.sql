-- 0010: add D8 (expired coupon still applied) and D9 (payment card expiring
-- soon) to the drift_category enum. Both are key-only detectors (no CSV).
--
-- Postgres can't add enum values inside a multi-statement transaction in older
-- versions, and ADD VALUE is not transactional alongside other DDL. Run each
-- on its own. IF NOT EXISTS makes this idempotent / re-runnable.
--
-- Apply on the session pooler (5432), same as prior migrations:
--   DRIZZLE_DATABASE_URL=postgres://...:5432/... psql -f drizzle/0010_drift_category_d8_d9.sql
-- or paste into the Supabase SQL editor. MUST be applied before any audit can
-- persist a D8/D9 finding, or the insert fails the enum check.

ALTER TYPE "public"."drift_category" ADD VALUE IF NOT EXISTS 'D8';
ALTER TYPE "public"."drift_category" ADD VALUE IF NOT EXISTS 'D9';
