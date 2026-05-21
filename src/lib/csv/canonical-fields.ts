// src/lib/csv/canonical-fields.ts
//
// The canonical CSV schema Driftcheck's detectors consume — single source of
// truth for the AI column-mapping step. Field names MUST match the header keys
// parser.ts validates; the drift-guard test in suggest-mapping.test.ts
// cross-checks these against parser.ts's exported REQUIRED_FIELDS /
// OPTIONAL_FIELDS so the two cannot drift silently.

export interface CanonicalField {
  /** Header key as it must appear after mapping for parser.ts to accept it. */
  readonly name: string;
  readonly required: boolean;
  /** Plain-language description handed to the mapping model. */
  readonly description: string;
}

export const CANONICAL_FIELDS: readonly CanonicalField[] = [
  {
    name: "external_customer_id",
    required: true,
    description:
      "The customer's id in the founder's own application database — often a UUID or internal id; sometimes the Stripe customer id (cus_...).",
  },
  {
    name: "email",
    required: true,
    description: "The customer's email address.",
  },
  {
    name: "plan_code",
    required: true,
    description:
      'The founder\'s internal plan or tier name (e.g. "pro", "team", "starter"). Not a Stripe price id.',
  },
  {
    name: "status",
    required: true,
    description:
      "Subscription status in the founder's app. Expected values: active, past_due, canceled, paused, trialing, none, unpaid, incomplete, incomplete_expired.",
  },
  {
    name: "current_period_end",
    required: false,
    description: "When the current billing period ends (ISO date or epoch).",
  },
  {
    name: "created_at",
    required: false,
    description:
      "When the customer or subscription was created (ISO date or epoch).",
  },
  {
    name: "is_trial",
    required: false,
    description: "Boolean — whether the customer is currently on a trial.",
  },
  {
    name: "mrr_cents",
    required: false,
    description: "Monthly recurring revenue, as an integer number of cents.",
  },
  {
    name: "cancellation_reason",
    required: false,
    description: "Free-text reason a subscription was canceled.",
  },
  {
    name: "is_payment_failed",
    required: false,
    description: "Boolean — whether the customer's last payment failed.",
  },
];

export const CANONICAL_FIELD_NAMES: readonly string[] = CANONICAL_FIELDS.map(
  (f) => f.name,
);

export const REQUIRED_CANONICAL_FIELDS: readonly string[] = CANONICAL_FIELDS
  .filter((f) => f.required)
  .map((f) => f.name);

const NAME_SET: ReadonlySet<string> = new Set(CANONICAL_FIELD_NAMES);

export function isCanonicalField(name: string): boolean {
  return NAME_SET.has(name);
}

/** A user CSV's source header → a canonical field name. Produced by the AI
 *  mapping step, applied at parse time by parseCsv. */
export type ColumnMapping = Record<string, string>;
