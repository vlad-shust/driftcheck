// src/lib/recon/csv-index.ts

import type { ParsedRow } from "@/lib/csv/parser";

export interface IndexedCsv {
  /** All rows for a given (lowercased) email. SaaS apps with one user holding multiple subs produce multi-row entries. */
  byEmail: ReadonlyMap<string, readonly ParsedRow[]>;
  /** All rows for a given external_customer_id. Typically length 1, but the join must not silently drop dups. */
  byExternalCustomerId: ReadonlyMap<string, readonly ParsedRow[]>;
  totalRows: number;
  /**
   * id-first, email-fallback join used by D3/D6/D7. Returns every CSV row
   * that matches; detectors iterate so a multi-sub customer produces one
   * finding per CSV row. D5 uses `byEmail.has(...)` directly (key-existence
   * only) because §7.4 specifies email-only matching for that detector.
   */
  findCustomer: (
    customerId: string,
    email: string | null | undefined,
  ) => readonly ParsedRow[];
}

// Trusts the parser invariant: `ParsedRow.email` is always lowercased.
// Detector contract is "lookup by lowercased email" — see parser.ts.
export function buildIndexedCsv(rows: readonly ParsedRow[]): IndexedCsv {
  const byEmail = new Map<string, ParsedRow[]>();
  const byExternalCustomerId = new Map<string, ParsedRow[]>();
  for (const row of rows) {
    appendTo(byEmail, row.email, row);
    appendTo(byExternalCustomerId, row.externalCustomerId, row);
  }
  return {
    byEmail,
    byExternalCustomerId,
    totalRows: rows.length,
    findCustomer(customerId, email) {
      const byId = byExternalCustomerId.get(customerId);
      if (byId && byId.length > 0) return byId;
      if (!email) return [];
      return byEmail.get(email.toLowerCase()) ?? [];
    },
  };
}

function appendTo<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const existing = map.get(key);
  if (existing) {
    existing.push(value);
  } else {
    map.set(key, [value]);
  }
}
