CREATE TYPE "public"."audit_run_status" AS ENUM('pending', 'running', 'completed', 'failed');--> statement-breakpoint
CREATE TYPE "public"."audit_run_trigger" AS ENUM('manual', 'cron_hourly', 'cron_nightly', 'rerun');--> statement-breakpoint
CREATE TYPE "public"."drift_category" AS ENUM('D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7');--> statement-breakpoint
CREATE TYPE "public"."drift_severity" AS ENUM('low', 'medium', 'high', 'critical');--> statement-breakpoint
CREATE TYPE "public"."monitor_job_kind" AS ENUM('event_delta_poll', 'nightly_full_scan', 'csv_purge', 'pdf_resend');--> statement-breakpoint
CREATE TYPE "public"."monitor_job_status" AS ENUM('pending', 'running', 'completed', 'failed');--> statement-breakpoint
CREATE TYPE "public"."subscription_status" AS ENUM('trialing', 'active', 'past_due', 'canceled');--> statement-breakpoint
CREATE TYPE "public"."workspace_plan" AS ENUM('free_audit', 'monitor', 'monitor_annual');--> statement-breakpoint
CREATE TABLE "audit_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"audit_id" uuid NOT NULL,
	"trigger" "audit_run_trigger" NOT NULL,
	"status" "audit_run_status" DEFAULT 'pending' NOT NULL,
	"stripe_cursor" jsonb,
	"findings_count" integer DEFAULT 0 NOT NULL,
	"total_leakage_cents" bigint DEFAULT 0 NOT NULL,
	"pdf_blob_ref" text,
	"pdf_signed_url_expires_at" timestamp with time zone,
	"emailed_to_user_at" timestamp with time zone,
	"error_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"csv_blob_ref" text,
	"plan_code_to_price_id_map" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "drift_findings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"audit_run_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"category" "drift_category" NOT NULL,
	"severity" "drift_severity" NOT NULL,
	"stripe_object_type" text,
	"stripe_object_id" text,
	"csv_row_external_id" text,
	"stripe_value" jsonb,
	"csv_value" jsonb,
	"dollar_impact_cents" bigint DEFAULT 0 NOT NULL,
	"explanation" text,
	"dedupe_key" text NOT NULL,
	"deduped_finding_id" uuid,
	"acknowledged_at" timestamp with time zone,
	"dismissed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "event_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid,
	"user_id" uuid,
	"event_name" text NOT NULL,
	"properties" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "events_synced" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"stripe_event_id" text NOT NULL,
	"type" text NOT NULL,
	"stripe_created_at" timestamp with time zone NOT NULL,
	"pending_webhooks_at_observation" integer,
	"request_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "monitor_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"kind" "monitor_job_kind" NOT NULL,
	"inngest_run_id" text,
	"new_findings_count" integer DEFAULT 0 NOT NULL,
	"status" "monitor_job_status" DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"stripe_customer_id" text NOT NULL,
	"stripe_subscription_id" text NOT NULL,
	"status" "subscription_status" NOT NULL,
	"current_period_end" timestamp with time zone,
	"trial_end" timestamp with time zone,
	"price_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscriptions_workspace_id_unique" UNIQUE("workspace_id")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"last_login_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "webhook_endpoints_observed" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"audit_run_id" uuid,
	"stripe_endpoint_id" text NOT NULL,
	"url" text NOT NULL,
	"enabled_events" text[],
	"success_ratio_30d" numeric(5, 4),
	"last_failure_at" timestamp with time zone,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspaces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"display_name" text,
	"stripe_key_encrypted" text,
	"stripe_account_id" text,
	"slack_webhook_url_encrypted" text,
	"plan" "workspace_plan" DEFAULT 'free_audit' NOT NULL,
	"our_stripe_subscription_id" text,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audit_runs" ADD CONSTRAINT "audit_runs_audit_id_audits_id_fk" FOREIGN KEY ("audit_id") REFERENCES "public"."audits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audits" ADD CONSTRAINT "audits_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drift_findings" ADD CONSTRAINT "drift_findings_audit_run_id_audit_runs_id_fk" FOREIGN KEY ("audit_run_id") REFERENCES "public"."audit_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drift_findings" ADD CONSTRAINT "drift_findings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events_synced" ADD CONSTRAINT "events_synced_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monitor_jobs" ADD CONSTRAINT "monitor_jobs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_endpoints_observed" ADD CONSTRAINT "webhook_endpoints_observed_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_endpoints_observed" ADD CONSTRAINT "webhook_endpoints_observed_audit_run_id_audit_runs_id_fk" FOREIGN KEY ("audit_run_id") REFERENCES "public"."audit_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_runs_audit_id_idx" ON "audit_runs" USING btree ("audit_id");--> statement-breakpoint
CREATE INDEX "audit_runs_status_idx" ON "audit_runs" USING btree ("status");--> statement-breakpoint
CREATE INDEX "drift_findings_ws_cat_ack_idx" ON "drift_findings" USING btree ("workspace_id","category","acknowledged_at" NULLS FIRST);--> statement-breakpoint
CREATE INDEX "drift_findings_run_idx" ON "drift_findings" USING btree ("audit_run_id");--> statement-breakpoint
CREATE UNIQUE INDEX "drift_findings_dedupe_idx" ON "drift_findings" USING btree ("audit_run_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "event_log_event_idx" ON "event_log" USING btree ("event_name");--> statement-breakpoint
CREATE INDEX "event_log_ws_idx" ON "event_log" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "events_synced_ws_event_idx" ON "events_synced" USING btree ("workspace_id","stripe_event_id");--> statement-breakpoint
CREATE INDEX "events_synced_type_idx" ON "events_synced" USING btree ("type");--> statement-breakpoint
CREATE INDEX "monitor_jobs_ws_kind_idx" ON "monitor_jobs" USING btree ("workspace_id","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "webhook_endpoints_ws_endpoint_run_idx" ON "webhook_endpoints_observed" USING btree ("workspace_id","stripe_endpoint_id","audit_run_id");--> statement-breakpoint
CREATE INDEX "workspaces_owner_idx" ON "workspaces" USING btree ("owner_user_id");--> statement-breakpoint
CREATE INDEX "workspaces_deleted_idx" ON "workspaces" USING btree ("deleted_at");