// src/lib/recon/plan-map.ts — §7.4 D4: modal-price per plan_code from
// CSV-Stripe joins, gated by PLAN_MAP_DERIVATION thresholds.

import { PriceId } from "@/lib/types/brand";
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
    for (const row of csvRows) {
      let counts = buckets.get(row.planCode);
      if (!counts) {
        counts = new Map<string, number>();
        buckets.set(row.planCode, counts);
      }
      counts.set(priceId, (counts.get(priceId) ?? 0) + 1);
    }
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
