// src/lib/recon/plan-map.ts — §7.4 D4: modal-price per plan_code from
// CSV-Stripe joins, gated by PLAN_MAP_DERIVATION thresholds.

import { PriceId } from "@/lib/types/brand";
import type { ParsedRow } from "@/lib/csv/parser";
import type { IndexedCsv } from "./csv-index";
import { expandedCustomer, type StripeSubscription } from "./types";
import { PLAN_MAP_DERIVATION } from "./heuristics";

export function derivePlanMap(
  indexedCsv: IndexedCsv,
  subscriptions: readonly StripeSubscription[],
): Record<string, PriceId> {
  const buckets = new Map<string, Map<string, number>>();

  for (const sub of subscriptions) {
    const priceId = sub.items?.data[0]?.price?.id;
    if (!priceId) continue;
    const customer = expandedCustomer(sub.customer);
    if (!customer) continue;
    const csvRows = indexedCsv.findCustomer(customer.id, customer.email);
    // One vote PER SUBSCRIPTION, not per matched row. The locked email-fallback
    // returns every row sharing an email, so counting each row would let a
    // single subscription cast N votes and defeat the modal-consensus
    // threshold. Collapse the matched rows to their modal plan_code first.
    const planCode = modalPlanCode(csvRows);
    if (planCode === null) continue;
    let counts = buckets.get(planCode);
    if (!counts) {
      counts = new Map<string, number>();
      buckets.set(planCode, counts);
    }
    counts.set(priceId, (counts.get(priceId) ?? 0) + 1);
  }

  // null-prototype: CSV plan_code values like "__proto__" can't shadow
  // Object.prototype on the D4 lookup.
  const map = Object.create(null) as Record<string, PriceId>;
  for (const [planCode, counts] of buckets) {
    let total = 0;
    let modalPrice = "";
    let modalCount = 0;
    for (const [priceId, count] of counts) {
      total += count;
      if (count > modalCount) {
        modalCount = count;
        modalPrice = priceId;
      }
    }
    if (total < PLAN_MAP_DERIVATION.minSample) continue;
    if (modalCount / total < PLAN_MAP_DERIVATION.minModalShare) continue;
    map[planCode] = PriceId(modalPrice);
  }

  return map;
}

/** The plan_code shared by the rows matched to one subscription. Returns null
 *  when the match is ambiguous (a tie between distinct plan_codes) so that
 *  subscription abstains rather than mis-voting. */
function modalPlanCode(rows: readonly ParsedRow[]): string | null {
  if (rows.length === 0) return null;
  if (rows.length === 1) return rows[0]?.planCode ?? null;
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.planCode, (counts.get(r.planCode) ?? 0) + 1);
  let best: string | null = null;
  let bestCount = 0;
  let tied = false;
  for (const [code, c] of counts) {
    if (c > bestCount) {
      best = code;
      bestCount = c;
      tied = false;
    } else if (c === bestCount) {
      tied = true;
    }
  }
  return tied ? null : best;
}
