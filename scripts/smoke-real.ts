// scripts/smoke-real.ts
//
// First-ever real-Stripe end-to-end run. Reads the seed manifest,
// builds a CSV that intentionally disagrees with seeded state in
// known ways, runs runScan against real Stripe, prints findings.
//
// Reads rk_test_... from /tmp/.dc-stripe-rk (mode 600, outside repo).
// No credentials in command-line env or process logs.

import { readFileSync, writeFileSync } from "node:fs";
import { runScan } from "../src/lib/recon/run-scan";
import { StripeClient } from "../src/lib/recon/stripe-client";
import { buildIndexedCsv } from "../src/lib/recon/csv-index";
import {
  AuditId,
  AuditRunId,
  WorkspaceId,
} from "../src/lib/types/brand";
import type { Finding } from "../src/lib/recon/types";
import type { ParsedRow } from "../src/lib/csv/parser";

const RK = readFileSync("/tmp/.dc-stripe-rk", "utf8").trim();
if (!RK.startsWith("rk_test_")) {
  console.error("Refusing to run without an rk_test_ key in /tmp/.dc-stripe-rk.");
  process.exit(1);
}

interface ManifestCustomer {
  id: string;
  email: string;
  intent: string;
  subId: string | null;
  subStatus: string | null;
  priceId: string | null;
  currentPeriodEnd: number | null;
  amountPaidCents: number;
}
interface Manifest {
  customers: ManifestCustomer[];
  webhookEndpoints: string[];
}

const manifest: Manifest = JSON.parse(
  readFileSync("/tmp/.dc-seed-manifest.json", "utf8"),
);

// Build a CSV that lies in known ways:
//   active1@ : truthful → no finding
//   active2@ : status=canceled (Stripe says active) → D3 leaked-service
//   active3@ : current_period_end shifted +5 days (>24h tol) → D7 drift
//   active4@ : truthful (no D4 attempt — needs 3+ samples)
//   active5@ : OMITTED → D5 ghost (active sub + paid invoices in Stripe)
//   canceled1@ : status=active (Stripe says canceled) → D3 phantom
//   canceled2@ : OMITTED → D5 ghost (paid customer not in CSV)
//   pastdue1@, pastdue2@: truthful (incomplete subs, no D6 path)
//   ghost1@ : OMITTED (zero-amount invoices, won't aggregate)

const csvRows: ParsedRow[] = [];

function findCustomer(email: string): ManifestCustomer | undefined {
  return manifest.customers.find((c) => c.email === email);
}

function epochToDate(epochSec: number): Date {
  return new Date(epochSec * 1000);
}
function shiftDays(epochSec: number, days: number): Date {
  return new Date((epochSec + days * 86400) * 1000);
}

const a1 = findCustomer("active1@dcsmoke.test")!;
csvRows.push({
  externalCustomerId: a1.id,
  email: a1.email,
  planCode: "pro",
  status: "active",
  mrrCents: 2900,
  currentPeriodEnd: epochToDate(a1.currentPeriodEnd!),
  isPaymentFailed: false,
});

const a2 = findCustomer("active2@dcsmoke.test")!;
csvRows.push({
  externalCustomerId: a2.id,
  email: a2.email,
  planCode: "starter",
  status: "canceled", // LIE: Stripe says active → D3 leaked-service (critical)
  mrrCents: 900,
  currentPeriodEnd: epochToDate(a2.currentPeriodEnd!),
  isPaymentFailed: false,
});

const a3 = findCustomer("active3@dcsmoke.test")!;
csvRows.push({
  externalCustomerId: a3.id,
  email: a3.email,
  planCode: "pro",
  status: "active",
  mrrCents: 2900,
  currentPeriodEnd: shiftDays(a3.currentPeriodEnd!, 5), // +5 days → D7 drift
  isPaymentFailed: false,
});

const a4 = findCustomer("active4@dcsmoke.test")!;
csvRows.push({
  externalCustomerId: a4.id,
  email: a4.email,
  planCode: "starter",
  status: "active",
  mrrCents: 900,
  currentPeriodEnd: epochToDate(a4.currentPeriodEnd!),
  isPaymentFailed: false,
});

// active5 OMITTED → D5 ghost

const c1 = findCustomer("canceled1@dcsmoke.test")!;
csvRows.push({
  externalCustomerId: c1.id,
  email: c1.email,
  planCode: "pro",
  status: "active", // LIE: Stripe says canceled → D3 phantom (high)
  mrrCents: 2900,
  currentPeriodEnd: epochToDate(c1.currentPeriodEnd!),
  isPaymentFailed: false,
});

// canceled2 OMITTED → D5 ghost

const p1 = findCustomer("pastdue1@dcsmoke.test")!;
csvRows.push({
  externalCustomerId: p1.id,
  email: p1.email,
  planCode: "pro",
  status: "active",
  mrrCents: 2900,
  currentPeriodEnd: epochToDate(p1.currentPeriodEnd!),
  isPaymentFailed: false,
});

const p2 = findCustomer("pastdue2@dcsmoke.test")!;
csvRows.push({
  externalCustomerId: p2.id,
  email: p2.email,
  planCode: "pro",
  status: "active",
  mrrCents: 2900,
  currentPeriodEnd: epochToDate(p2.currentPeriodEnd!),
  isPaymentFailed: false,
});

console.log(`built CSV with ${csvRows.length} rows (active5 + canceled2 + ghost1 omitted to trigger D5)\n`);

const WS = WorkspaceId("ws_smoke");
const AUDIT = AuditId("aud_smoke");
const RUN = AuditRunId("run_smoke");

async function main(): Promise<void> {
let persistedFindings: Finding[] = [];
let runState: "running" | "completed" | "failed" = "running";
let completedSummary: {
  findingsCount: number;
  totalLeakageCents: number;
  partialErrors: string[] | null;
} | null = null;

const startedAt = Date.now();
const result = await runScan(RUN, {
  loadContext: async () => ({
    workspaceId: WS,
    auditId: AUDIT,
    encryptedStripeKey: "stub-not-used",
    csvBlobRef: "stub-not-used",
    columnMapping: null,
    workspaceDisplayName: "Smoke Test",
    stripeAccountIdLast4: "ZZTQ",
  }),
  decryptKey: async () => RK,
  loadCsv: async () => buildIndexedCsv(csvRows),
  buildStripeClient: (k) => {
    const c = new StripeClient({ fetch: globalThis.fetch, apiKey: k });
    return {
      listWebhookEndpoints: () => c.listWebhookEndpoints(),
      listEventsSince: (since) => c.listEventsSince(since),
      listPaidInvoicesSince: (since) => c.listPaidInvoicesSince(since),
      listSubscriptionsForCustomer: (id) => c.listSubscriptionsForCustomer(id),
      listSubscriptionsCreatedSince: (since) =>
        c.listSubscriptionsCreatedSince(since),
      listActiveSubscriptions: () => c.listActiveSubscriptions(),
    };
  },
  markRunning: async () => {
    runState = "running";
    return true;
  },
  persistFindings: async (args) => {
    persistedFindings = [...args.findings];
  },
  markCompleted: async (_id, args) => {
    runState = "completed";
    completedSummary = args;
  },
  markFailed: async (_id, msg) => {
    runState = "failed";
    console.error("RUN FAILED:", msg);
  },
  setAuditPlanMap: async () => true,
});

const wallMs = Date.now() - startedAt;

console.log("=== runScan result ===");
console.log(JSON.stringify(result, null, 2));
console.log(`\nwall time: ${wallMs}ms`);
console.log(`run state: ${runState}`);
if (completedSummary) {
  console.log(`completed summary: ${JSON.stringify(completedSummary, null, 2)}`);
}

console.log(`\n=== ${persistedFindings.length} findings ===`);
const byCategory: Record<string, number> = {};
for (const f of persistedFindings) {
  byCategory[f.category] = (byCategory[f.category] ?? 0) + 1;
  console.log(
    `  [${f.category}] ${f.severity.padEnd(8)} ${(f.stripeObjectId ?? "—").padEnd(40)} → $${(f.dollarImpactCents / 100).toFixed(2)}`,
  );
  console.log(`     ${f.explanation.replace(/\n/g, " ").slice(0, 200)}`);
}
console.log(`\nby category: ${JSON.stringify(byCategory)}`);

writeFileSync(
  "/tmp/.dc-smoke-findings.json",
  JSON.stringify(
    {
      runResult: result,
      wallMs,
      runState,
      completedSummary,
      findings: persistedFindings,
    },
    null,
    2,
  ),
);
console.log("\nwrote findings to /tmp/.dc-smoke-findings.json");
}

main().catch((err) => {
  console.error("smoke FAILED:", err);
  process.exit(1);
});
