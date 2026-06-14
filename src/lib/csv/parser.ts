// src/lib/csv/parser.ts

import { parse as parseSync } from "csv-parse/sync";
import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat";
import utc from "dayjs/plugin/utc";
import { SIMPLE_EMAIL_RE } from "@/lib/validation/patterns";
import { isCanonicalField, type ColumnMapping } from "./canonical-fields";

dayjs.extend(utc);
dayjs.extend(customParseFormat);

export const MAX_CSV_BYTES = 10 * 1024 * 1024; // 10 MB
export const MALFORMED_HARD_FAIL_THRESHOLD = 0.05; // 5%

export const APP_DB_STATUSES = [
  "active",
  "past_due",
  "canceled",
  "paused",
  "trialing",
  "none",
  "unpaid",
  "incomplete",
  "incomplete_expired",
] as const satisfies readonly string[];

export type AppDbStatus = (typeof APP_DB_STATUSES)[number];

const STATUS_SET: ReadonlySet<string> = new Set(APP_DB_STATUSES);

// Exported so suggest-mapping.test.ts can cross-check that canonical-fields.ts
// (the AI-mapping schema source of truth) stays in sync with what the parser
// actually validates.
export const REQUIRED_FIELDS = [
  "external_customer_id",
  "email",
  "plan_code",
  "status",
] as const;

export const OPTIONAL_FIELDS = [
  "current_period_end",
  "created_at",
  "is_trial",
  "mrr_cents",
  "cancellation_reason",
  "is_payment_failed",
] as const;

const KNOWN_FIELDS: ReadonlySet<string> = new Set([
  ...REQUIRED_FIELDS,
  ...OPTIONAL_FIELDS,
]);

export interface ParsedRow {
  externalCustomerId: string;
  /** Always lowercased — invariant relied on by `buildIndexedCsv`. */
  email: string;
  planCode: string;
  status: AppDbStatus;
  currentPeriodEnd?: Date;
  createdAt?: Date;
  isTrial?: boolean;
  mrrCents?: number;
  cancellationReason?: string;
  isPaymentFailed?: boolean;
}

export interface ParseWarning {
  row: number; // 1-indexed (excluding header). 0 means file-level.
  field?: string;
  message: string;
}

export interface ParseResult {
  rows: ParsedRow[];
  warnings: ParseWarning[];
  totalRows: number;
  malformedRows: number;
  malformedPct: number;
}

export class CsvParseError extends Error {
  public readonly errors: readonly ParseWarning[];
  public readonly malformedPct: number;
  public readonly totalRows: number;
  constructor(
    errors: readonly ParseWarning[],
    malformedPct: number,
    totalRows: number,
    messageOverride?: string,
  ) {
    super(
      messageOverride ??
        `CSV malformed: ${(malformedPct * 100).toFixed(1)}% of ${totalRows} rows had errors (>=${(MALFORMED_HARD_FAIL_THRESHOLD * 100).toFixed(0)}% threshold)`,
    );
    this.name = "CsvParseError";
    this.errors = errors;
    this.malformedPct = malformedPct;
    this.totalRows = totalRows;
  }
}

// ─── Decode helper ────────────────────────────────────────────────────────

/** UTF-8 with Latin-1 fallback (and a warning if we fall back). */
function decode(buffer: Uint8Array): { text: string; warning?: ParseWarning } {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    return { text };
  } catch {
    const text = new TextDecoder("latin1").decode(buffer);
    return {
      text,
      warning: {
        row: 0,
        message:
          "File is not valid UTF-8; decoded as Latin-1. Some characters may render incorrectly.",
      },
    };
  }
}

// ─── Date parsing ─────────────────────────────────────────────────────────

// C8: any date the CSV provides must fall in a sane window. A 10-digit
// numeric ID column (e.g., legacy app user_id) parses as 2009-era epoch
// seconds and produces D7 false-positives for every row. Reject anything
// outside [2020-01-01, 2100-01-01).
const MIN_DATE_MS = Date.UTC(2020, 0, 1);
const MAX_DATE_MS = Date.UTC(2100, 0, 1);

// Parse non-epoch dates against an explicit format allow-list in UTC. Passing
// `undefined` as the format made dayjs fall through to native `Date`, which
// parses slash/textual dates (05/15/2026, "May 15, 2026") in the HOST's local
// time zone — so the same CSV produced different instants on a non-UTC machine
// (dev / self-host). An explicit list keeps parsing deterministic and UTC.
const DATE_FORMATS = [
  "YYYY-MM-DD",
  "YYYY-MM-DDTHH:mm:ss",
  "YYYY-MM-DDTHH:mm:ss[Z]", // literal Z = UTC
  "YYYY-MM-DDTHH:mm:ssZ", // numeric offset, e.g. +05:00
  "YYYY-MM-DDTHH:mm:ss.SSS[Z]",
  "YYYY-MM-DDTHH:mm:ss.SSSZ",
  "YYYY-MM-DD HH:mm:ss",
  "MM/DD/YYYY",
  "M/D/YYYY",
  "MMM D, YYYY",
  "MMMM D, YYYY",
] as const;

function inSanityRange(d: Date): boolean {
  const ms = d.getTime();
  return Number.isFinite(ms) && ms >= MIN_DATE_MS && ms < MAX_DATE_MS;
}

function parseDate(raw: string): Date | undefined {
  const trimmed = raw.trim();
  if (trimmed === "") return undefined;
  // Epoch seconds (10 digits) or millis (13 digits)
  if (/^\d{10}$/.test(trimmed)) {
    const d = new Date(Number(trimmed) * 1000);
    return inSanityRange(d) ? d : undefined;
  }
  if (/^\d{13}$/.test(trimmed)) {
    const d = new Date(Number(trimmed));
    return inSanityRange(d) ? d : undefined;
  }
  // Try each format individually: dayjs.utc() does NOT keep UTC mode when handed
  // an ARRAY of formats (it parses in local time), but it does for a single one.
  for (const fmt of DATE_FORMATS) {
    const d = dayjs.utc(trimmed, fmt, true);
    if (d.isValid()) {
      const dt = d.toDate();
      return inSanityRange(dt) ? dt : undefined;
    }
  }
  return undefined;
}

function parseBool(raw: string): boolean | undefined {
  const v = raw.trim().toLowerCase();
  if (v === "true" || v === "1" || v === "yes") return true;
  if (v === "false" || v === "0" || v === "no") return false;
  return undefined;
}

// ─── Main entry ───────────────────────────────────────────────────────────

/**
 * source header (trimmed, lowercased) → canonical field. Only entries whose
 * target is a real canonical field are kept — a stray value would otherwise
 * rename a column to an unknown header.
 */
function buildHeaderLookup(
  mapping: ColumnMapping | undefined,
): ReadonlyMap<string, string> {
  const lookup = new Map<string, string>();
  if (mapping === undefined) return lookup;
  for (const [source, target] of Object.entries(mapping)) {
    if (isCanonicalField(target)) {
      lookup.set(source.trim().toLowerCase(), target);
    }
  }
  return lookup;
}

/**
 * Parse a CSV into canonical rows. When `mapping` is supplied (from the AI
 * column-mapping step), each source header is renamed to its canonical field
 * during parsing — the required-header check and the rest of the parser then
 * run unchanged. Without `mapping`, behaviour is exactly as before.
 */
export function parseCsv(
  input: Uint8Array | Buffer,
  mapping?: ColumnMapping,
): ParseResult {
  const buf = input instanceof Uint8Array ? input : Uint8Array.from(input);
  const headerLookup = buildHeaderLookup(mapping);

  if (buf.byteLength > MAX_CSV_BYTES) {
    throw new CsvParseError(
      [
        {
          row: 0,
          message: `File exceeds ${MAX_CSV_BYTES} bytes (got ${buf.byteLength}). Contact us about the deeper-audit upsell for larger files.`,
        },
      ],
      1,
      0,
    );
  }

  const warnings: ParseWarning[] = [];
  const decoded = decode(buf);
  if (decoded.warning) warnings.push(decoded.warning);

  // Captured from the columns callback so the required-header check reads the
  // HEADER line, not Object.keys(firstDataRow): with relax_column_count a short
  // first data row omits trailing keys, which used to look like a missing
  // required header and falsely reject the whole file.
  let headerNames: string[] = [];
  let records: Array<Record<string, string>>;
  try {
    records = parseSync(decoded.text, {
      columns: (header: string[]) => {
        const renamed = header.map((h) => {
          const norm = h.trim().toLowerCase();
          return headerLookup.get(norm) ?? norm;
        });
        headerNames = renamed;
        // A mapping that renames two columns onto the same canonical field —
        // or onto a name an unmapped literal column already has — would make
        // csv-parse silently keep only the last, feeding wrong data into the
        // detectors. Fail loudly instead. Only checked when a mapping is in
        // effect, so raw CSVs with pre-existing duplicate headers are
        // unaffected.
        if (headerLookup.size > 0) {
          const seen = new Set<string>();
          for (const name of renamed) {
            if (seen.has(name)) {
              const msg = `Column mapping produces a duplicate "${name}" column — two source columns map to the same field.`;
              throw new CsvParseError([{ row: 0, message: msg }], 1, 0, msg);
            }
            seen.add(name);
          }
        }
        return renamed;
      },
      bom: true,
      skip_empty_lines: true,
      trim: true,
      relax_column_count: true,
    }) as Array<Record<string, string>>;
  } catch (err) {
    // A CsvParseError from inside the columns callback (mapping collision) is
    // already structured — pass it through instead of double-wrapping it in a
    // generic message.
    if (err instanceof CsvParseError) throw err;
    throw new CsvParseError(
      [
        {
          row: 0,
          message: `csv-parse failure: ${err instanceof Error ? err.message : String(err)}`,
        },
      ],
      1,
      0,
    );
  }

  // Verify required headers are present (read from the header line).
  if (records.length === 0) {
    throw new CsvParseError(
      [{ row: 0, message: "CSV has no data rows." }],
      1,
      0,
    );
  }
  const presentHeaders = new Set(headerNames);
  const missing = REQUIRED_FIELDS.filter((f) => !presentHeaders.has(f));
  if (missing.length > 0) {
    const msg = `Missing required headers: ${missing.join(", ")}`;
    throw new CsvParseError([{ row: 0, message: msg }], 1, 0, msg);
  }
  // Warn on unknown headers (kept ignored, not fatal).
  for (const h of presentHeaders) {
    if (!KNOWN_FIELDS.has(h)) {
      warnings.push({
        row: 0,
        field: h,
        message: `Unknown column "${h}" — ignored.`,
      });
    }
  }

  const rows: ParsedRow[] = [];
  let malformedRows = 0;

  for (let i = 0; i < records.length; i++) {
    const r = records[i];
    if (r === undefined) continue;
    const rowNum = i + 1;
    const rowWarnings: ParseWarning[] = [];

    const externalCustomerId = (r["external_customer_id"] ?? "").trim();
    const rawEmail = (r["email"] ?? "").trim();
    const planCode = (r["plan_code"] ?? "").trim();
    const rawStatus = (r["status"] ?? "").trim().toLowerCase();

    // Hard requirements
    if (externalCustomerId === "") {
      rowWarnings.push({
        row: rowNum,
        field: "external_customer_id",
        message: "missing or blank",
      });
    }
    if (rawEmail === "") {
      rowWarnings.push({ row: rowNum, field: "email", message: "missing or blank" });
    } else if (!SIMPLE_EMAIL_RE.test(rawEmail)) {
      rowWarnings.push({
        row: rowNum,
        field: "email",
        message: "not a valid email shape",
      });
    }
    if (planCode === "") {
      rowWarnings.push({
        row: rowNum,
        field: "plan_code",
        message: "missing or blank",
      });
    }

    // Status: normalise; if unknown, warn and fall back to 'active' for the JOIN.
    let status: AppDbStatus;
    if (rawStatus === "") {
      rowWarnings.push({ row: rowNum, field: "status", message: "missing or blank" });
      status = "active";
    } else if (STATUS_SET.has(rawStatus)) {
      status = rawStatus as AppDbStatus;
    } else {
      rowWarnings.push({
        row: rowNum,
        field: "status",
        message: 'unknown status, treating as "active" for join',
      });
      status = "active";
    }

    // Optional fields
    let currentPeriodEnd: Date | undefined;
    const cpeRaw = r["current_period_end"];
    if (cpeRaw !== undefined && cpeRaw.trim() !== "") {
      currentPeriodEnd = parseDate(cpeRaw);
      if (currentPeriodEnd === undefined) {
        rowWarnings.push({
          row: rowNum,
          field: "current_period_end",
          message: "not a parseable ISO/epoch date",
        });
      }
    }

    let createdAt: Date | undefined;
    const caRaw = r["created_at"];
    if (caRaw !== undefined && caRaw.trim() !== "") {
      createdAt = parseDate(caRaw);
      if (createdAt === undefined) {
        rowWarnings.push({
          row: rowNum,
          field: "created_at",
          message: "not a parseable ISO/epoch date",
        });
      }
    }

    let isTrial: boolean | undefined;
    const itRaw = r["is_trial"];
    if (itRaw !== undefined && itRaw.trim() !== "") {
      isTrial = parseBool(itRaw);
      if (isTrial === undefined) {
        rowWarnings.push({
          row: rowNum,
          field: "is_trial",
          message: "not a boolean",
        });
      }
    }

    let mrrCents: number | undefined;
    const mcRaw = r["mrr_cents"];
    if (mcRaw !== undefined && mcRaw.trim() !== "") {
      const n = Number(mcRaw.trim());
      if (Number.isFinite(n) && Number.isInteger(n)) {
        mrrCents = n;
      } else {
        rowWarnings.push({
          row: rowNum,
          field: "mrr_cents",
          message: "not an integer",
        });
      }
    }

    const cancellationReason = r["cancellation_reason"]?.trim();

    let isPaymentFailed: boolean | undefined;
    const ipfRaw = r["is_payment_failed"];
    if (ipfRaw !== undefined && ipfRaw.trim() !== "") {
      isPaymentFailed = parseBool(ipfRaw);
      if (isPaymentFailed === undefined) {
        rowWarnings.push({
          row: rowNum,
          field: "is_payment_failed",
          message: "not a boolean",
        });
      }
    }

    // A row is "malformed" if any required field failed validation.
    const requiredFieldErrors = rowWarnings.filter(
      (w) =>
        w.field === "external_customer_id" ||
        w.field === "email" ||
        w.field === "plan_code",
    );
    const isMalformed = requiredFieldErrors.length > 0;
    if (isMalformed) {
      malformedRows++;
      warnings.push(...rowWarnings);
      continue;
    }

    // Soft warnings (status fallback, optional field issues) carried forward.
    warnings.push(...rowWarnings);

    rows.push({
      externalCustomerId,
      email: rawEmail.toLowerCase(),
      planCode,
      status,
      ...(currentPeriodEnd !== undefined ? { currentPeriodEnd } : {}),
      ...(createdAt !== undefined ? { createdAt } : {}),
      ...(isTrial !== undefined ? { isTrial } : {}),
      ...(mrrCents !== undefined ? { mrrCents } : {}),
      ...(cancellationReason !== undefined && cancellationReason !== ""
        ? { cancellationReason }
        : {}),
      ...(isPaymentFailed !== undefined ? { isPaymentFailed } : {}),
    });
  }

  // C4: surface duplicate join keys so founders see when their CSV has
  // multiple rows per email/external_customer_id. The detectors handle
  // multi-row matches correctly, but the founder may have intended each
  // user to be unique — better to warn than silently emit N findings.
  pushDuplicateKeyWarnings(rows, warnings);

  const totalRows = records.length;
  const malformedPct = totalRows > 0 ? malformedRows / totalRows : 0;

  if (malformedPct >= MALFORMED_HARD_FAIL_THRESHOLD) {
    throw new CsvParseError(warnings, malformedPct, totalRows);
  }

  return { rows, warnings, totalRows, malformedRows, malformedPct };
}

function pushDuplicateKeyWarnings(
  rows: readonly ParsedRow[],
  warnings: ParseWarning[],
): void {
  const emailCounts = new Map<string, number>();
  const idCounts = new Map<string, number>();
  for (const r of rows) {
    emailCounts.set(r.email, (emailCounts.get(r.email) ?? 0) + 1);
    idCounts.set(
      r.externalCustomerId,
      (idCounts.get(r.externalCustomerId) ?? 0) + 1,
    );
  }
  for (const [, count] of emailCounts) {
    if (count > 1) {
      warnings.push({
        row: 0,
        field: "email",
        message: `${count} rows share the same email — detectors will emit one finding per matching row.`,
      });
    }
  }
  for (const [, count] of idCounts) {
    if (count > 1) {
      warnings.push({
        row: 0,
        field: "external_customer_id",
        message: `${count} rows share the same external_customer_id — detectors will emit one finding per matching row.`,
      });
    }
  }
}
