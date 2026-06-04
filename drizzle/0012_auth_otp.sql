-- 0012: Passwordless email-OTP store. One row per issued sign-in code.
--
-- code_hash is sha256(code) — the plaintext code is never stored. Codes are
-- single-use (consumed_at) with a per-row attempt cap + short TTL; enforcement
-- lives in src/lib/auth/otp-service.ts. The (email, created_at) index serves
-- the "latest unconsumed code for this email" lookup on verify.
--
-- RLS enabled, no policies (same convention as 0006 / 0011): anon +
-- authenticated see zero rows and cannot write; server paths bypass because
-- Drizzle connects via the txn pooler as the project Postgres role (BYPASSRLS)
-- and the service-role key always bypasses.
--
-- Rollback:
--   DROP TABLE IF EXISTS "auth_otp";
--
-- Preflight: none — new table, idempotent on re-run.

CREATE TABLE IF NOT EXISTS "auth_otp" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "email" text NOT NULL,
  "code_hash" text NOT NULL,
  "expires_at" timestamptz NOT NULL,
  "attempts" integer NOT NULL DEFAULT 0,
  "consumed_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "auth_otp_email_created_idx"
  ON "auth_otp" ("email", "created_at");

ALTER TABLE "auth_otp" ENABLE ROW LEVEL SECURITY;
