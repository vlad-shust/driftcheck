// src/lib/types/brand.ts
//
// Branded primitive types per the locked stack (§7.1: ts-hero, zero-`any`,
// branded types). A branded string is a string at runtime but a distinct type
// at compile time, so `WorkspaceId` cannot be passed where `StripeCustomerId`
// is expected.

declare const __brand: unique symbol;

export type Brand<T, B extends string> = T & { readonly [__brand]: B };

export type WorkspaceId = Brand<string, "WorkspaceId">;
export type UserId = Brand<string, "UserId">;
export type AuditId = Brand<string, "AuditId">;
export type AuditRunId = Brand<string, "AuditRunId">;
export type DriftFindingId = Brand<string, "DriftFindingId">;

export type StripeCustomerId = Brand<string, "StripeCustomerId">;
export type StripeSubscriptionId = Brand<string, "StripeSubscriptionId">;
export type StripeAccountId = Brand<string, "StripeAccountId">;
export type StripeEventId = Brand<string, "StripeEventId">;
export type StripeBillingEventId = Brand<string, "StripeBillingEventId">;
export type PriceId = Brand<string, "PriceId">;
export type ProductId = Brand<string, "ProductId">;
export type WebhookEndpointId = Brand<string, "WebhookEndpointId">;

// Constructor helpers — use at trust boundaries (DB reads, API parsers)
// where the runtime string has just been validated.
export const WorkspaceId = (s: string): WorkspaceId => s as WorkspaceId;
export const UserId = (s: string): UserId => s as UserId;
export const AuditId = (s: string): AuditId => s as AuditId;
export const AuditRunId = (s: string): AuditRunId => s as AuditRunId;
export const DriftFindingId = (s: string): DriftFindingId =>
  s as DriftFindingId;

export const StripeCustomerId = (s: string): StripeCustomerId =>
  s as StripeCustomerId;
export const StripeSubscriptionId = (s: string): StripeSubscriptionId =>
  s as StripeSubscriptionId;
export const StripeAccountId = (s: string): StripeAccountId =>
  s as StripeAccountId;
export const StripeEventId = (s: string): StripeEventId => s as StripeEventId;
export const StripeBillingEventId = (s: string): StripeBillingEventId =>
  s as StripeBillingEventId;
export const PriceId = (s: string): PriceId => s as PriceId;
export const ProductId = (s: string): ProductId => s as ProductId;
export const WebhookEndpointId = (s: string): WebhookEndpointId =>
  s as WebhookEndpointId;

// Drift detector category (§7.4) — D1..D7. Branded so it can't be confused
// with a generic string.
export type DriftCategory =
  | "D1" // webhook silent failure
  | "D2" // webhook delivery failure
  | "D3" // subscription state mismatch
  | "D4" // plan/price drift
  | "D5" // customer-existence drift
  | "D6" // failed-payment / dunning drift
  | "D7" // trial / period-end drift
  | "D8" // expired coupon still applied
  | "D9" // payment card expiring soon
  | "D10"; // uncollected subscription (past-due / unpaid)

export type DriftSeverity = "low" | "medium" | "high" | "critical";

export type WorkspacePlan = "free_audit" | "monitor" | "monitor_annual";

export type AuditRunStatus =
  | "pending"
  | "running"
  | "completed"
  | "failed";

export type AuditRunTrigger =
  | "manual"
  | "cron_hourly"
  | "cron_nightly"
  | "rerun";
