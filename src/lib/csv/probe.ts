// src/lib/csv/probe.ts
//
// Lightweight, zero-dependency CSV reader used client-side before upload.
// It parses just enough rows to probe a file's shape for the AI column-mapping
// step. Deliberately NOT the authoritative parser — that is parser.ts, which
// runs server-side on the decrypted file with csv-parse. Keeping this hand-
// rolled avoids bundling a full CSV parser into the browser.

import type { CsvProbe } from "./probe.types";

const PROBE_BYTES = 32 * 1024;
const SAMPLE_ROWS = 3;
const MAX_CELL_CHARS = 80;

interface RawParse {
  rows: string[][];
  /** True when parsing stopped because `maxRows` was reached (not EOF). */
  hitMaxRows: boolean;
}

/**
 * Minimal RFC-4180-ish reader: comma-separated, double-quote-wrapped fields,
 * `""` for an escaped quote, `\n` / `\r\n` / `\r` record terminators. Stops
 * after `maxRows` complete records so a huge file never gets fully scanned.
 */
export function parseDelimitedRows(text: string, maxRows: number): RawParse {
  const rows: string[][] = [];
  let field = "";
  let record: string[] = [];
  let inQuotes = false;
  let touched = false; // any char seen since the last record boundary

  const endRecord = (): boolean => {
    record.push(field);
    rows.push(record);
    field = "";
    record = [];
    touched = false;
    return rows.length >= maxRows;
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i);

    if (inQuotes) {
      if (ch === '"') {
        if (text.charAt(i + 1) === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field === "") {
      inQuotes = true;
      touched = true;
      continue;
    }
    if (ch === ",") {
      touched = true;
      record.push(field);
      field = "";
      continue;
    }
    if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text.charAt(i + 1) === "\n") i++;
      // Skip blank lines that sit between records.
      if (!touched && record.length === 0 && field === "") continue;
      if (endRecord()) return { rows, hitMaxRows: true };
      continue;
    }

    touched = true;
    field += ch;
  }

  // Flush a trailing record with no terminating newline.
  if (touched || field !== "" || record.length > 0) endRecord();

  return { rows, hitMaxRows: false };
}

function capCell(value: string): string {
  const trimmed = value.trim();
  return trimmed.length > MAX_CELL_CHARS
    ? trimmed.slice(0, MAX_CELL_CHARS)
    : trimmed;
}

/**
 * Turn raw probe text into headers + aligned sample rows. `truncated` says
 * whether the text was cut from a larger file — if so, the final parsed
 * record may be incomplete and is dropped unless every wanted row was found.
 */
export function probeText(text: string, truncated: boolean): CsvProbe {
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const { rows, hitMaxRows } = parseDelimitedRows(clean, SAMPLE_ROWS + 1);

  const usable = [...rows];
  if (truncated && !hitMaxRows && usable.length > 0) usable.pop();

  const headerRow = usable.shift() ?? [];
  const headers = headerRow.map(capCell);
  const width = headers.length;

  const samples = usable.slice(0, SAMPLE_ROWS).map((row) => {
    const cells = row.slice(0, width).map(capCell);
    while (cells.length < width) cells.push("");
    return cells;
  });

  return { headers, samples, truncated };
}

/** Read the leading slice of an uploaded file and probe its shape. */
export async function probeCsvFile(file: Blob): Promise<CsvProbe> {
  const text = await file.slice(0, PROBE_BYTES).text();
  return probeText(text, file.size > PROBE_BYTES);
}
