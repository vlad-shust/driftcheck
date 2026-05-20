// src/lib/csv/probe.types.ts
//
// Shapes for the client-side CSV probe (V1.6 column mapping). The probe reads
// only the first slice of an uploaded file to learn its headers + a few
// sample rows — enough to ask the AI Gateway for a column mapping without
// shipping the whole file anywhere. The authoritative parse stays server-side
// in parser.ts.

export interface CsvProbe {
  /** Header cells, trimmed, original case preserved for display. */
  headers: string[];
  /** Up to 3 data rows, each padded/sliced to `headers.length`. */
  samples: string[][];
  /** True when the file is larger than the probed slice. */
  truncated: boolean;
}
