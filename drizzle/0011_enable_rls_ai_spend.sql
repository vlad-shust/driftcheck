-- 0011: Enable Row-Level Security on ai_spend_daily.
--
-- 0008 created ai_spend_daily (the global daily AI-spend ceiling counter) but
-- omitted the `ENABLE ROW LEVEL SECURITY` that 0006 applied to every other
-- public table, so it shipped reachable by the anon role via PostgREST.
-- Supabase's security advisor flagged it `rls_disabled_in_public` (ERROR) on
-- 2026-05-31.
--
-- Same reasoning as 0006: turn RLS on, add no policies. anon + authenticated
-- then see zero rows and cannot write; server-side paths keep working because
-- they bypass RLS (Drizzle via the txn pooler connects as the project Postgres
-- role, which holds BYPASSRLS; the service-role key always bypasses).
--
-- Rollback:
--   ALTER TABLE "ai_spend_daily" DISABLE ROW LEVEL SECURITY;
--
-- Preflight: none — pure ALTER, no data touched, idempotent on re-run.

ALTER TABLE "ai_spend_daily" ENABLE ROW LEVEL SECURITY;
