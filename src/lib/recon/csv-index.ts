// src/lib/recon/csv-index.ts

import type { ParsedRow } from "@/lib/csv/parser";

export interface IndexedCsv {
  byEmail: ReadonlyMap<string, ParsedRow>;
  byExternalCustomerId: ReadonlyMap<string, ParsedRow>;
  totalRows: number;
  /**
   * id-first, email-fallback join used by D3/D6/D7. D5 uses `byEmail`
   * directly because §7.4 specifies email-only matching for that detector.
   */
  findCustomer: (
    customerId: string,
    email: string | null | undefined,
  ) => ParsedRow | undefined;
}

// Trusts the parser invariant: `ParsedRow.email` is always lowercased.
// Detector contract is "lookup by lowercased email" — see parser.ts.
export function buildIndexedCsv(rows: readonly ParsedRow[]): IndexedCsv {
  const byEmail = new Map<string, ParsedRow>();
  const byExternalCustomerId = new Map<string, ParsedRow>();
  for (const row of rows) {
    byEmail.set(row.email, row);
    byExternalCustomerId.set(row.externalCustomerId, row);
  }
  return {
    byEmail,
    byExternalCustomerId,
    totalRows: rows.length,
    findCustomer(customerId, email) {
      const byId = byExternalCustomerId.get(customerId);
      if (byId) return byId;
      if (!email) return undefined;
      return byEmail.get(email.toLowerCase());
    },
  };
}
