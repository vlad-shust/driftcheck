-- 0006: Enable Row-Level Security on every public table.
--
-- Driftcheck reaches Postgres two ways:
--   1. Drizzle via the txn pooler (DRIZZLE_DATABASE_URL) — connects as the
--      project Postgres role, which holds BYPASSRLS. Unaffected by this
--      migration.
--   2. @supabase/supabase-js with SUPABASE_SERVICE_ROLE_KEY — service-role
--      always bypasses RLS by design. Unaffected.
--
-- The anon key path is not used anywhere in the codebase (no createClient
-- with anon, no NEXT_PUBLIC_SUPABASE_ANON_KEY). But Supabase's PostgREST +
-- Realtime endpoints honor RLS, so without it ON, anyone who got hold of
-- the anon key (e.g., a future client-side feature that exposes it) could
-- query every row. Supabase's security advisor flagged this as critical
-- on 2026-05-17.
--
-- Fix is intentionally minimal: turn RLS on, add no policies. With RLS
-- enabled and no policies, anon + authenticated roles see zero rows and
-- cannot write. Server-side paths (Drizzle, service role) keep working
-- because they bypass RLS.
--
-- Rollback:
--   ALTER TABLE "users" DISABLE ROW LEVEL SECURITY;
--   (...repeat for each table.)
--
-- Preflight: none — pure ALTER, no data touched, idempotent re-runs are
-- safe because Postgres treats repeat ENABLE as a no-op.

ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "workspaces" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "audits" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "audit_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "drift_findings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "subscriptions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stripe_billing_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "monitor_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "event_log" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "webhook_endpoints_observed" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "events_synced" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "marketing_findings" ENABLE ROW LEVEL SECURITY;
