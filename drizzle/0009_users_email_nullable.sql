-- 0009: Make users.email nullable. Backs the optional-email audit flow —
-- audits submitted without an email create an anonymous user row (download-only,
-- no email sent). The UNIQUE constraint stays: Postgres permits multiple NULLs
-- under a UNIQUE constraint, so anonymous users don't collide, while the
-- email-provided path keeps its onConflictDoUpdate(target: email) dedupe.
--
-- Rollback (only safe if no NULL-email rows exist):
--   DELETE FROM "users" WHERE "email" IS NULL;  -- or backfill placeholders
--   ALTER TABLE "users" ALTER COLUMN "email" SET NOT NULL;
--
-- Preflight: none — relaxing NOT NULL never fails on existing data.

ALTER TABLE "users" ALTER COLUMN "email" DROP NOT NULL;
