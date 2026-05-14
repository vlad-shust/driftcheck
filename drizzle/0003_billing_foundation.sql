-- 0003: Billing foundation — widen subscription_status enum, add
-- cancel_at_period_end to subscriptions, add stripe_billing_events for
-- webhook idempotency. Required by Phase 1 Spec 2 (Stripe Checkout) and
-- Spec 3 (Driftcheck billing webhook handler).
--
-- Rollback:
--   DROP TABLE IF EXISTS "stripe_billing_events";
--   ALTER TABLE "subscriptions" DROP COLUMN IF EXISTS "cancel_at_period_end";
--   (Enum values cannot be removed in Postgres without rewriting the type.
--    Leaving the extra labels in place is harmless if nothing references them.)
--
-- Preflight: nothing — no V1 code reads subscriptions.status today, so
-- widening the enum is safe.

ALTER TYPE "subscription_status" ADD VALUE IF NOT EXISTS 'incomplete';--> statement-breakpoint
ALTER TYPE "subscription_status" ADD VALUE IF NOT EXISTS 'incomplete_expired';--> statement-breakpoint
ALTER TYPE "subscription_status" ADD VALUE IF NOT EXISTS 'unpaid';--> statement-breakpoint
ALTER TYPE "subscription_status" ADD VALUE IF NOT EXISTS 'paused';--> statement-breakpoint

ALTER TABLE "subscriptions" ADD COLUMN "cancel_at_period_end" boolean NOT NULL DEFAULT false;--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "stripe_billing_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "stripe_event_id" text NOT NULL UNIQUE,
  "event_type" text NOT NULL,
  "received_at" timestamptz NOT NULL DEFAULT now(),
  "processed_at" timestamptz,
  "payload" jsonb
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "stripe_billing_events_unprocessed_idx"
  ON "stripe_billing_events" ("received_at")
  WHERE "processed_at" IS NULL;
