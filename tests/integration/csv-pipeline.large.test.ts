// tests/integration/csv-pipeline.large.test.ts
//
// Performance smoke test: a real ~10MB CSV (the documented MAX_CSV_BYTES
// ceiling) must parse + index + run a detector pass within 5 seconds.
// This is the canary for tracked risk **I15** in CLAUDE.md (csv-parse
// OOM on row-dense CSVs). The first real customer who uploads a
// near-cap CSV is otherwise the canary, and that's a bad place to
// learn we have a perf bug.
//
// We generate the CSV at test-time rather than committing a 10MB
// fixture. Deterministic content (seeded counter) so no flake.

import { describe, expect, it } from "vitest";
import { parseCsv, MAX_CSV_BYTES } from "@/lib/csv/parser";
import { buildIndexedCsv } from "@/lib/recon/csv-index";
import { detectD3 } from "@/lib/recon/detectors/d3-subscription-state";
import { AuditRunId, WorkspaceId } from "@/lib/types/brand";
import type { StripeSubscription } from "@/lib/recon/types";

const HEADER =
  "external_customer_id,email,plan_code,status,current_period_end,mrr_cents,is_payment_failed";

/** Synthesize a row of the right average size (~140 bytes). */
function row(i: number): string {
  // 8-char id + ~25-char email + plan + status + ISO ts + cents + bool
  // Padding the id with zero-prefix keeps the line width stable and
  // sortable, helping spot regressions in profile output.
  const id = `cust_${String(i).padStart(8, "0")}`;
  const email = `user_${String(i).padStart(8, "0")}@example.com`;
  const status = i % 7 === 0 ? "canceled" : "active";
  const periodEnd = "2026-09-01T00:00:00Z";
  const mrr = 2900;
  const failed = i % 11 === 0 ? "true" : "false";
  return `${id},${email},pro,${status},${periodEnd},${mrr},${failed}`;
}

/** Build a CSV body whose total bytes approach (but stay under) MAX_CSV_BYTES. */
function buildLargeCsv(targetBytes: number): {
  bytes: Uint8Array;
  rowCount: number;
} {
  const chunks: string[] = [HEADER];
  let size = HEADER.length + 1;
  let i = 0;
  while (size < targetBytes) {
    const r = row(i);
    chunks.push(r);
    size += r.length + 1;
    i++;
  }
  const text = chunks.join("\n") + "\n";
  return { bytes: new TextEncoder().encode(text), rowCount: i };
}

describe("CSV pipeline — 10MB performance smoke", () => {
  it("10MB parse + index + detectD3 completes within 5 seconds", () => {
    // 9.5MB target — leaves headroom under the 10MB MAX_CSV_BYTES so the
    // size guard isn't the failure mode if the generator overshoots.
    const target = Math.floor(MAX_CSV_BYTES * 0.95);
    const { bytes, rowCount } = buildLargeCsv(target);

    expect(bytes.byteLength).toBeGreaterThan(8 * 1024 * 1024); // > 8MB
    expect(bytes.byteLength).toBeLessThan(MAX_CSV_BYTES); // safe under cap

    const start = performance.now();

    const parsed = parseCsv(bytes);
    expect(parsed.malformedRows).toBe(0);
    expect(parsed.totalRows).toBe(rowCount);

    const idx = buildIndexedCsv(parsed.rows);
    expect(idx.totalRows).toBe(rowCount);

    // 5 random lookups — must be O(1) Map access, not a scan.
    const sampleStart = performance.now();
    for (let s = 0; s < 5; s++) {
      const i = Math.floor((s * rowCount) / 5);
      const found = idx.findCustomer(
        `cust_${String(i).padStart(8, "0")}`,
        null,
      );
      expect(found).toHaveLength(1);
    }
    const sampleMs = performance.now() - sampleStart;
    expect(sampleMs).toBeLessThan(50); // 10ms per lookup max

    // Run D3 against ~100 hand-built Stripe subs that mostly match
    // canceled CSV rows — exercises the detector hot path on a dense index.
    const subs: StripeSubscription[] = [];
    for (let s = 0; s < 100; s++) {
      const i = s * 7; // CSV row 7,14,...,693 → all `canceled` status
      subs.push({
        id: `sub_perf_${s}`,
        status: "active",
        customer: {
          id: `cust_${String(i).padStart(8, "0")}`,
          email: `user_${String(i).padStart(8, "0")}@example.com`,
        },
        created: 1735689600,
      });
    }
    const d3 = detectD3({
      workspaceId: WorkspaceId("ws_perf"),
      auditRunId: AuditRunId("run_perf"),
      subscriptions: subs,
      indexedCsv: idx,
    });
    // 100 subs all matching canceled CSV rows → 100 leaked-service findings.
    expect(d3.findings.length).toBe(100);

    const totalMs = performance.now() - start;
    expect(totalMs).toBeLessThan(5000);

    // Visible signal in test output for any future tuning runs.
    // eslint-disable-next-line no-console
    console.log(
      `[perf] 10MB CSV: ${rowCount} rows, parse+index+D3 ${Math.round(totalMs)}ms (cap 5000ms)`,
    );
  }, 10_000);
});
