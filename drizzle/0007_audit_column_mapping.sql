-- 0007: Persist the V1.6 AI column mapping (source CSV header → canonical
-- field) on the audit row. parseCsv must apply it on every run — finalize,
-- the recon job, and nightly monitor re-scans — so it cannot live only in
-- the one-time intake request; it has to be queryable from the audit.
--
-- Rollback:
--   ALTER TABLE "audits" DROP COLUMN IF EXISTS "column_mapping";
--
-- Preflight: nothing — column is nullable with no default; existing audits
-- are unaffected (null means the CSV headers were already canonical).

ALTER TABLE "audits" ADD COLUMN IF NOT EXISTS "column_mapping" jsonb;
