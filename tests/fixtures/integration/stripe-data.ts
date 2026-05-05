// tests/fixtures/integration/stripe-data.ts
//
// Stripe-side fixture data paired with `customers.csv`. Each subscription
// is keyed to a CSV row by `customer.id` (= externalCustomerId) so the
// detector chain produces a deterministic, well-known finding set.
//
// Shapes here MUST match `src/lib/recon/types.ts` exactly. They were
// hand-built from the type definitions, not from a recorded Stripe
// response — the next step (V1.5 or earlier) is to replace this with
// real test-mode recordings or a `stripe-mock` integration.

import type {
  StripeSubscription,
} from "@/lib/recon/types";
import type { AggregatedCustomer } from "@/lib/recon/detectors/d5-customer-existence";

const ts = (iso: string): number => Math.floor(new Date(iso).getTime() / 1000);

const CREATED = ts("2025-08-01T00:00:00Z");

export const SUBSCRIPTIONS: StripeSubscription[] = [
  // ── Clean: Stripe active + CSV active (no findings expected) ──────────
  {
    id: "sub_clean_1",
    status: "active",
    customer: { id: "cust_001", email: "clean1@example.com" },
    created: CREATED,
    items: { data: [{ current_period_end: ts("2026-09-01T00:00:00Z") }] },
  },
  {
    id: "sub_clean_2",
    status: "active",
    customer: { id: "cust_002", email: "clean2@example.com" },
    created: CREATED,
    items: { data: [{ current_period_end: ts("2026-09-15T00:00:00Z") }] },
  },
  {
    id: "sub_clean_3",
    status: "active",
    customer: { id: "cust_003", email: "clean3@example.com" },
    created: CREATED,
    items: { data: [{ current_period_end: ts("2026-09-20T00:00:00Z") }] },
  },
  // ── D3 leaked service: Stripe-active + CSV-canceled (critical) ────────
  {
    id: "sub_leaked_1",
    status: "active",
    customer: { id: "cust_010", email: "leaked1@example.com" },
    created: CREATED,
    items: { data: [{ current_period_end: ts("2025-12-01T00:00:00Z") }] },
  },
  {
    id: "sub_leaked_2",
    status: "active",
    customer: { id: "cust_011", email: "leaked2@example.com" },
    created: CREATED,
    items: { data: [{ current_period_end: ts("2025-11-15T00:00:00Z") }] },
  },
  // ── D3 phantom: Stripe-canceled + CSV-active (high) ───────────────────
  {
    id: "sub_phantom_1",
    status: "canceled",
    customer: { id: "cust_020", email: "phantom1@example.com" },
    created: CREATED,
  },
  // ── D6 stuck dunning: Stripe past_due + CSV active + !isPaymentFailed ─
  {
    id: "sub_dunning_1",
    status: "past_due",
    customer: { id: "cust_030", email: "dunning1@example.com" },
    created: CREATED,
  },
  {
    id: "sub_dunning_2",
    status: "past_due",
    customer: { id: "cust_031", email: "dunning2@example.com" },
    created: CREATED,
  },
  // ── D6 suppressed: past_due but CSV says isPaymentFailed=true ─────────
  {
    id: "sub_known_1",
    status: "past_due",
    customer: { id: "cust_040", email: "known1@example.com" },
    created: CREATED,
  },
  // ── D7 drift: Stripe period_end vs CSV current_period_end >24h apart ──
  {
    id: "sub_drift_1",
    status: "active",
    customer: { id: "cust_050", email: "drift1@example.com" },
    created: CREATED,
    items: { data: [{ current_period_end: ts("2026-08-30T00:00:00Z") }] },
    // CSV says 2026-09-15; Stripe says 2026-08-30 → 16 days off → fires.
  },
  // ── D7 within tolerance: 6h difference (under 24h) — no finding ───────
  {
    id: "sub_tight_1",
    status: "active",
    customer: { id: "cust_060", email: "tight1@example.com" },
    created: CREATED,
    items: { data: [{ current_period_end: ts("2026-09-01T18:00:00Z") }] },
    // CSV says 2026-09-01T12:00:00Z; Stripe says 2026-09-01T18:00:00Z → 6h
  },
];

// D5: Stripe paid customers NOT in the CSV by email. Two ghosts.
export const D5_AGGREGATES = new Map<string, AggregatedCustomer>([
  [
    "cus_ghost_a",
    {
      customerId: "cus_ghost_a",
      email: "ghost_a@example.com",
      paidCents: 9900,
    },
  ],
  [
    "cus_ghost_b",
    {
      customerId: "cus_ghost_b",
      email: "ghost_b@example.com",
      paidCents: 4900,
    },
  ],
]);

// D5 needs to know whether each ghost has an active sub or just paid invoices.
export const D5_GHOST_SUB_STATUS = new Map<
  string,
  "active" | "one_time_only"
>([
  ["cus_ghost_a", "active"], // critical
  ["cus_ghost_b", "one_time_only"], // high
]);

// ── Expected golden findings per detector ────────────────────────────────
export const EXPECTED = {
  D3: 3, // 2 leaked + 1 phantom
  D5: 2, // 2 ghosts
  D6: 2, // 2 stuck dunning (1 suppressed by isPaymentFailed)
  D7: 1, // 1 drift (the 6h-off one is within tolerance)
  total: 8,
} as const;
