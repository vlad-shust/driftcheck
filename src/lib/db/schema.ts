// src/lib/db/schema.ts
//
// 10 tables per §7.3. RLS policies are managed in Supabase; Drizzle scoping
// enforced by always filtering on workspace_id at the query layer.

import {
  bigint,
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import type {
  AuditId,
  AuditRunId,
  AuditRunStatus,
  AuditRunTrigger,
  DriftCategory,
  DriftFindingId,
  DriftSeverity,
  PriceId,
  StripeAccountId,
  StripeCustomerId,
  StripeEventId,
  StripeSubscriptionId,
  UserId,
  WebhookEndpointId,
  WorkspaceId,
  WorkspacePlan,
} from "@/lib/types/brand";
import type { ColumnMapping } from "@/lib/csv/canonical-fields";

// ─── Enums ────────────────────────────────────────────────────────────────

export const driftCategory = pgEnum("drift_category", [
  "D1", "D2", "D3", "D4", "D5", "D6", "D7", "D8", "D9", "D10",
]);

export const driftSeverity = pgEnum("drift_severity", [
  "low", "medium", "high", "critical",
]);

export const workspacePlan = pgEnum("workspace_plan", [
  "free_audit", "monitor", "monitor_annual",
]);

export const auditRunTrigger = pgEnum("audit_run_trigger", [
  "manual", "cron_hourly", "cron_nightly", "rerun",
]);

export const auditRunStatus = pgEnum("audit_run_status", [
  "pending", "running", "completed", "failed",
]);

export const subscriptionStatus = pgEnum("subscription_status", [
  "trialing",
  "active",
  "past_due",
  "canceled",
  "incomplete",
  "incomplete_expired",
  "unpaid",
  "paused",
]);

export const monitorJobKind = pgEnum("monitor_job_kind", [
  "event_delta_poll",
  "nightly_full_scan",
  "csv_purge",
  "pdf_resend",
]);

export const monitorJobStatus = pgEnum("monitor_job_status", [
  "pending", "running", "completed", "failed",
]);

// ─── Tables ───────────────────────────────────────────────────────────────

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom().$type<UserId>(),
    // Nullable: legacy audits submitted without an email created an anonymous
    // user (email is now required at intake, but old rows persist). Postgres
    // allows multiple NULLs under a UNIQUE
    // constraint. When present, callers lowercase the email before insert
    // (per §7.6); the real unique constraint (not a functional index on
    // `lower(email)`) lets Drizzle's `onConflictDoUpdate({ target: users.email })`
    // work for the email-provided path.
    email: text("email").unique(),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
);

export const workspaces = pgTable(
  "workspaces",
  {
    id: uuid("id").primaryKey().defaultRandom().$type<WorkspaceId>(),
    ownerUserId: uuid("owner_user_id")
      .notNull()
      .$type<UserId>()
      .references(() => users.id, { onDelete: "restrict" }),
    displayName: text("display_name"),
    stripeKeyEncrypted: text("stripe_key_encrypted"), // base64 sealed_box
    stripeAccountId: text("stripe_account_id").$type<StripeAccountId>(),
    slackWebhookUrlEncrypted: text("slack_webhook_url_encrypted"),
    plan: workspacePlan("plan").notNull().default("free_audit"),
    ourStripeSubscriptionId: text("our_stripe_subscription_id"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("workspaces_owner_idx").on(t.ownerUserId),
    index("workspaces_deleted_idx").on(t.deletedAt),
    // R5 / C6: idempotent intake — refresh / double-click / Inngest retry
    // must not create duplicate workspace rows for the same (user, stripe
    // acct) pair. The 0001 migration applies NULLS NOT DISTINCT manually
    // (Drizzle's uniqueIndex helper doesn't yet expose the modifier as of
    // drizzle-kit current). Without it, two NULL stripe_account_id rows
    // for the same owner would both succeed and break idempotency.
    uniqueIndex("workspaces_owner_acct_idx").on(t.ownerUserId, t.stripeAccountId),
  ],
);

export const audits = pgTable("audits", {
  id: uuid("id").primaryKey().defaultRandom().$type<AuditId>(),
  workspaceId: uuid("workspace_id")
    .notNull()
    .$type<WorkspaceId>()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  csvBlobRef: text("csv_blob_ref"), // Supabase Storage path: csv-uploads/{ws}/{audit}.csv.enc
  // V1.6: AI column mapping (source CSV header → canonical field) confirmed by
  // the user at intake. Persisted here because parseCsv must apply it on every
  // run — finalize, the recon job, and nightly monitor re-scans alike.
  columnMapping: jsonb("column_mapping").$type<ColumnMapping | null>(),
  // V1.7: Stripe key mode at intake, derived from the rk_live_/rk_test_ prefix.
  // Drives the "one free LIVE audit per Stripe account" gate — test-mode audits
  // run free unlimited and never consume the slot. NULL = pre-V1.7 / unknown,
  // which deliberately never trips the gate (the gate matches `livemode = true`).
  livemode: boolean("livemode").$type<boolean>(),
  planCodeToPriceIdMap: jsonb("plan_code_to_price_id_map")
    .$type<Record<string, PriceId>>(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const auditRuns = pgTable(
  "audit_runs",
  {
    id: uuid("id").primaryKey().defaultRandom().$type<AuditRunId>(),
    auditId: uuid("audit_id")
      .notNull()
      .$type<AuditId>()
      .references(() => audits.id, { onDelete: "cascade" }),
    trigger: auditRunTrigger("trigger").notNull(),
    status: auditRunStatus("status").notNull().default("pending").$type<AuditRunStatus>(),
    stripeCursor: jsonb("stripe_cursor").$type<unknown>(),
    findingsCount: integer("findings_count").notNull().default(0),
    totalLeakageCents: bigint("total_leakage_cents", { mode: "number" })
      .notNull()
      .default(0),
    pdfBlobRef: text("pdf_blob_ref"),
    pdfSignedUrlExpiresAt: timestamp("pdf_signed_url_expires_at", {
      withTimezone: true,
    }),
    emailedToUserAt: timestamp("emailed_to_user_at", { withTimezone: true }),
    errorMessage: text("error_message"),
    /**
     * Per-detector-input failures from RunScanResult.partialErrors. When
     * non-null, the audit completed in degraded mode (D2 always; D5/D3/
     * D6/D7 may have skipped). PII-scrubbed at the orchestrator boundary
     * via scrubString so customer IDs/emails embedded in Stripe error
     * bodies don't land in the row.
     */
    partialErrors: jsonb("partial_errors").$type<string[] | null>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("audit_runs_audit_id_idx").on(t.auditId),
    index("audit_runs_status_idx").on(t.status),
  ],
);

export const driftFindings = pgTable(
  "drift_findings",
  {
    id: uuid("id").primaryKey().defaultRandom().$type<DriftFindingId>(),
    auditRunId: uuid("audit_run_id")
      .notNull()
      .$type<AuditRunId>()
      .references(() => auditRuns.id, { onDelete: "cascade" }),
    // Denormalized for the §7.3 (workspace_id, category, acknowledged_at) index
    // and to keep RLS scoping cheap (no JOIN-through-audit-run on every read).
    workspaceId: uuid("workspace_id")
      .notNull()
      .$type<WorkspaceId>()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    category: driftCategory("category").notNull().$type<DriftCategory>(),
    severity: driftSeverity("severity").notNull().$type<DriftSeverity>(),
    stripeObjectType: text("stripe_object_type"),
    stripeObjectId: text("stripe_object_id"),
    csvRowExternalId: text("csv_row_external_id"),
    stripeValue: jsonb("stripe_value").$type<unknown>(),
    csvValue: jsonb("csv_value").$type<unknown>(),
    dollarImpactCents: bigint("dollar_impact_cents", { mode: "number" })
      .notNull()
      .default(0),
    explanation: text("explanation"),
    dedupeKey: text("dedupe_key").notNull(),
    dedupedFindingId: uuid("deduped_finding_id").$type<DriftFindingId>(),
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
    dismissedAt: timestamp("dismissed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // §7.3: Index `(workspace_id, category, acknowledged_at NULLS FIRST)`
    index("drift_findings_ws_cat_ack_idx").on(
      t.workspaceId,
      t.category,
      sql`${t.acknowledgedAt} NULLS FIRST`,
    ),
    index("drift_findings_run_idx").on(t.auditRunId),
    uniqueIndex("drift_findings_dedupe_idx").on(
      t.auditRunId,
      t.dedupeKey,
    ),
  ],
);

export const subscriptions = pgTable("subscriptions", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id")
    .notNull()
    .unique()
    .$type<WorkspaceId>()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  stripeCustomerId: text("stripe_customer_id")
    .notNull()
    .$type<StripeCustomerId>(),
  stripeSubscriptionId: text("stripe_subscription_id")
    .notNull()
    .$type<StripeSubscriptionId>(),
  status: subscriptionStatus("status").notNull(),
  currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }),
  trialEnd: timestamp("trial_end", { withTimezone: true }),
  cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
  priceId: text("price_id").$type<PriceId>(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const stripeBillingEvents = pgTable(
  "stripe_billing_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    stripeEventId: text("stripe_event_id").notNull().unique().$type<StripeEventId>(),
    eventType: text("event_type").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    payload: jsonb("payload").$type<unknown>(),
  },
  (t) => [
    index("stripe_billing_events_unprocessed_idx")
      .on(t.receivedAt)
      .where(sql`${t.processedAt} IS NULL`),
  ],
);

export const monitorJobs = pgTable(
  "monitor_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .$type<WorkspaceId>()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    kind: monitorJobKind("kind").notNull(),
    inngestRunId: text("inngest_run_id"),
    newFindingsCount: integer("new_findings_count").notNull().default(0),
    status: monitorJobStatus("status").notNull().default("pending"),
    digestSentAt: timestamp("digest_sent_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("monitor_jobs_ws_kind_idx").on(t.workspaceId, t.kind)],
);

export const eventLog = pgTable(
  "event_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id").$type<WorkspaceId>(),
    userId: uuid("user_id").$type<UserId>(),
    eventName: text("event_name").notNull(),
    properties: jsonb("properties"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("event_log_event_idx").on(t.eventName),
    index("event_log_ws_idx").on(t.workspaceId),
  ],
);

export const webhookEndpointsObserved = pgTable(
  "webhook_endpoints_observed",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .$type<WorkspaceId>()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    auditRunId: uuid("audit_run_id")
      .$type<AuditRunId>()
      .references(() => auditRuns.id, { onDelete: "cascade" }),
    stripeEndpointId: text("stripe_endpoint_id")
      .notNull()
      .$type<WebhookEndpointId>(),
    url: text("url").notNull(),
    enabledEvents: text("enabled_events").array(),
    successRatio30d: numeric("success_ratio_30d", { precision: 5, scale: 4 }),
    lastFailureAt: timestamp("last_failure_at", { withTimezone: true }),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("webhook_endpoints_ws_endpoint_run_idx").on(
      t.workspaceId,
      t.stripeEndpointId,
      t.auditRunId,
    ),
  ],
);

export const eventsSynced = pgTable(
  "events_synced",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .$type<WorkspaceId>()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    stripeEventId: text("stripe_event_id").notNull().$type<StripeEventId>(),
    type: text("type").notNull(),
    stripeCreatedAt: timestamp("stripe_created_at", { withTimezone: true })
      .notNull(),
    pendingWebhooksAtObservation: integer("pending_webhooks_at_observation"),
    requestId: text("request_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("events_synced_ws_event_idx").on(
      t.workspaceId,
      t.stripeEventId,
    ),
    index("events_synced_type_idx").on(t.type),
  ],
);

// ─── Marketing surface (landing page widget only) ─────────────────────────

/**
 * Seed table that backs the public "Recent findings · last 7 days" ledger on
 * the landing page. Rows here are synthetic — NOT customer data — so there
 * is no privacy surface. Populated by `scripts/seed-marketing-findings.ts`.
 */
export const marketingFindings = pgTable(
  "marketing_findings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    amountCents: integer("amount_cents").notNull(),
    category: driftCategory("category").$type<DriftCategory>().notNull(),
    accountMask: text("account_mask").notNull(),
    objectMask: text("object_mask").notNull(),
    ageDays: integer("age_days").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("marketing_findings_created_at_idx").on(t.createdAt)],
);

// ─── V1.6 AI spend counter ────────────────────────────────────────────────

/**
 * Per-(UTC-date, kind) running total of cents spent on AI gateway calls.
 * Backs the global spend ceiling for the column-mapping endpoint. Day key
 * is set explicitly from JS (`new Date().toISOString().slice(0,10)`) so we
 * never depend on the DB session timezone.
 */
export const aiSpendDaily = pgTable(
  "ai_spend_daily",
  {
    spendDate: date("spend_date").notNull(),
    kind: text("kind").notNull(),
    centsSpent: bigint("cents_spent", { mode: "number" }).notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.spendDate, t.kind] })],
);

// ─── Passwordless sign-in: email OTP ──────────────────────────────────────

/**
 * One row per issued 6-digit sign-in code. `codeHash` is sha256(code) — the
 * plaintext is never stored. Single-use (`consumedAt`) with a per-row attempt
 * cap; see `src/lib/auth/otp-service.ts`. RLS enabled (no policies) per the
 * 0006/0011 convention — server paths bypass via the project Postgres role.
 */
export const authOtp = pgTable(
  "auth_otp",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    codeHash: text("code_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    attempts: integer("attempts").notNull().default(0),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("auth_otp_email_created_idx").on(t.email, t.createdAt)],
);

// ─── Inferred row types ───────────────────────────────────────────────────

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Workspace = typeof workspaces.$inferSelect;
export type NewWorkspace = typeof workspaces.$inferInsert;
export type Audit = typeof audits.$inferSelect;
export type NewAudit = typeof audits.$inferInsert;
export type AuditRun = typeof auditRuns.$inferSelect;
export type NewAuditRun = typeof auditRuns.$inferInsert;
export type DriftFinding = typeof driftFindings.$inferSelect;
export type NewDriftFinding = typeof driftFindings.$inferInsert;
export type Subscription = typeof subscriptions.$inferSelect;
export type NewSubscription = typeof subscriptions.$inferInsert;
export type StripeBillingEvent = typeof stripeBillingEvents.$inferSelect;
export type NewStripeBillingEvent = typeof stripeBillingEvents.$inferInsert;
export type MonitorJob = typeof monitorJobs.$inferSelect;
export type NewMonitorJob = typeof monitorJobs.$inferInsert;
export type EventLogEntry = typeof eventLog.$inferSelect;
export type NewEventLogEntry = typeof eventLog.$inferInsert;
export type WebhookEndpointObserved = typeof webhookEndpointsObserved.$inferSelect;
export type NewWebhookEndpointObserved = typeof webhookEndpointsObserved.$inferInsert;
export type EventSynced = typeof eventsSynced.$inferSelect;
export type NewEventSynced = typeof eventsSynced.$inferInsert;
export type MarketingFinding = typeof marketingFindings.$inferSelect;
export type NewMarketingFinding = typeof marketingFindings.$inferInsert;
export type AiSpendDaily = typeof aiSpendDaily.$inferSelect;
export type NewAiSpendDaily = typeof aiSpendDaily.$inferInsert;
export type AuthOtp = typeof authOtp.$inferSelect;
export type NewAuthOtp = typeof authOtp.$inferInsert;
