-- 0004: Track when the monitor-digest email was sent for a given scan,
-- so the digest step in `monitorScanRequested` is idempotent on retry.
-- A null `digest_sent_at` means the digest hasn't gone out yet for that
-- monitor_job; the orchestrator stamps it after a successful Resend send.
--
-- Rollback:
--   ALTER TABLE "monitor_jobs" DROP COLUMN IF EXISTS "digest_sent_at";
--
-- Preflight: nothing — column is nullable with no default; existing rows
-- are unaffected.

ALTER TABLE "monitor_jobs" ADD COLUMN "digest_sent_at" timestamptz;
