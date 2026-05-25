-- 0008: Daily AI-spend counter. Backs the V1.6 global spend ceiling for the
-- AI column-mapping endpoint. One row per (UTC date, kind); cents_spent is
-- incremented atomically per gateway call.
--
-- Rollback:
--   DROP TABLE IF EXISTS "ai_spend_daily";
--
-- Preflight: nothing — fresh table, no data dependencies.

CREATE TABLE IF NOT EXISTS "ai_spend_daily" (
  "spend_date" date NOT NULL,
  "kind" text NOT NULL,
  "cents_spent" bigint NOT NULL DEFAULT 0,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("spend_date", "kind")
);
