// src/lib/recon/finding-names.ts
//
// Founder-facing finding names. The internal D1..D7 detector codes (§7.4)
// stay in the DB enum (`drift_category`) and in `Finding.category`, but
// they MUST NOT appear in user-visible copy. Names here describe the
// symptom the founder sees, not the detector mechanism.

import type { DriftCategory } from "@/lib/types/brand";

/**
 * Maps internal detector code to the founder-facing finding name. The
 * exhaustive switch produces a TS compile error if a new DriftCategory
 * is added without a name (e.g., D8 metered-usage drift in V1.5).
 */
export function findingTypeName(category: DriftCategory): string {
  switch (category) {
    case "D1":
      return "Silent webhook failure";
    case "D2":
      return "Webhook delivery failure";
    case "D3":
      return "Subscription state mismatch";
    case "D4":
      return "Plan price drift";
    case "D5":
      return "Ghost-active customer";
    case "D6":
      return "Dunning drift";
    case "D7":
      return "Trial / period drift";
    case "D8":
      return "Expired discount still applied";
    case "D9":
      return "Card expiring soon";
    case "D10":
      return "Uncollected subscription";
  }
}
