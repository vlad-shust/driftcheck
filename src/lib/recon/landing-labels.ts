// Short, founder-friendly labels used by the public landing-page ledger.
// Intentionally separate from `finding-names.ts` (which the PDF + email
// use): the marketing widget runs lower-case fragments so rows feel like
// log lines, not headlines.

import type { DriftCategory } from "@/lib/types/brand";

export function landingLabel(category: DriftCategory): string {
  switch (category) {
    case "D1":
      return "silent webhook fail";
    case "D2":
      return "webhook delivery fail";
    case "D3":
      return "sub state mismatch";
    case "D4":
      return "plan / price drift";
    case "D5":
      return "ghost customer";
    case "D6":
      return "failed payment, still active";
    case "D7":
      return "trial never converted";
    case "D8":
      return "expired coupon";
    case "D9":
      return "card expiring soon";
    case "D10":
      return "past due, not collecting";
  }
}
