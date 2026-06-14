// src/lib/csv/parser.edge-cases.test.ts
//
// Edge cases that the existing 24-test parser.test.ts doesn't cover head-on.
// Real customer CSVs come from spreadsheet exports (Excel = CRLF, Google Sheets
// = LF, hand-edits = mixed), legacy DBs (quoted headers), and one-off scripts
// (header-only files). Pin behavior on each so we don't regress.

import { describe, expect, it } from "vitest";
import { parseCsv, CsvParseError } from "./parser";

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

const HEADER = "external_customer_id,email,plan_code,status";
const ROW = "cus_1,user@example.com,pro,active";

describe("parser line endings", () => {
  it("CRLF (\\r\\n) — parses identically to LF", () => {
    const lf = parseCsv(enc(`${HEADER}\n${ROW}\n`));
    const crlf = parseCsv(enc(`${HEADER}\r\n${ROW}\r\n`));
    expect(crlf.totalRows).toBe(lf.totalRows);
    expect(crlf.rows).toHaveLength(1);
    expect(crlf.rows[0]?.externalCustomerId).toBe("cus_1");
    expect(crlf.rows[0]?.email).toBe("user@example.com");
  });

  it("Trailing newline is ignored (skip_empty_lines)", () => {
    const out = parseCsv(enc(`${HEADER}\n${ROW}\n\n\n`));
    expect(out.rows).toHaveLength(1);
    expect(out.malformedRows).toBe(0);
  });

  it("Trailing CRLF (Excel export style) is ignored", () => {
    const out = parseCsv(enc(`${HEADER}\r\n${ROW}\r\n\r\n`));
    expect(out.rows).toHaveLength(1);
    expect(out.malformedRows).toBe(0);
  });

  it("Multi-row CRLF-only (Excel export) — all rows parse cleanly", () => {
    // Real Excel exports use CRLF throughout. Pin that this still works
    // for arbitrary row counts.
    const csv =
      `${HEADER}\r\n` +
      `cus_1,a@x.com,pro,active\r\n` +
      `cus_2,b@x.com,pro,canceled\r\n` +
      `cus_3,c@x.com,pro,past_due\r\n`;
    const out = parseCsv(enc(csv));
    expect(out.rows).toHaveLength(3);
    expect(out.malformedRows).toBe(0);
  });
});

describe("parser quoting", () => {
  it("Quoted headers — handled by csv-parse standard double-quote rule", () => {
    const csv = `"external_customer_id","email","plan_code","status"\n${ROW}\n`;
    const out = parseCsv(enc(csv));
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]?.externalCustomerId).toBe("cus_1");
  });

  it("Embedded comma in a quoted value — preserved literally", () => {
    const csv = `${HEADER},cancellation_reason\ncus_1,u@x.com,pro,active,"too expensive, switching to Foo"\n`;
    const out = parseCsv(enc(csv));
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]?.cancellationReason).toBe("too expensive, switching to Foo");
  });

  it("Embedded newline in a quoted value — preserved (csv-parse allows it)", () => {
    const csv = `${HEADER},cancellation_reason\ncus_1,u@x.com,pro,active,"line one\nline two"\n`;
    const out = parseCsv(enc(csv));
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]?.cancellationReason).toBe("line one\nline two");
  });

  it("Escaped double-quote inside quoted value (csv RFC 4180 doubling rule)", () => {
    const csv = `${HEADER},cancellation_reason\ncus_1,u@x.com,pro,active,"They said ""no"""\n`;
    const out = parseCsv(enc(csv));
    expect(out.rows[0]?.cancellationReason).toBe('They said "no"');
  });
});

describe("parser empty / minimal inputs", () => {
  it("Empty buffer — throws CsvParseError", () => {
    expect(() => parseCsv(enc(""))).toThrow(CsvParseError);
  });

  it("Header only (no rows) — throws 'no data rows'", () => {
    expect(() => parseCsv(enc(`${HEADER}\n`))).toThrow(CsvParseError);
    try {
      parseCsv(enc(`${HEADER}\n`));
    } catch (err) {
      if (err instanceof CsvParseError) {
        expect(err.errors[0]?.message).toMatch(/no data rows/i);
      } else {
        throw err;
      }
    }
  });

  it("Missing required header — throws and lists which one", () => {
    // omit `status`
    const out = enc(`external_customer_id,email,plan_code\ncus_1,u@x.com,pro\n`);
    expect(() => parseCsv(out)).toThrow(/Missing required headers.*status/i);
  });

  it("Short FIRST data row (missing trailing cols) doesn't falsely reject the whole CSV", () => {
    // Bug #4: the required-header check sampled Object.keys(records[0]) — the
    // first DATA row — not the header line. With relax_column_count, a ragged
    // first row omits trailing keys, so `status` looked absent and the whole
    // file was rejected. The header has all four columns, so it must parse.
    const out = parseCsv(
      enc(
        `external_customer_id,email,plan_code,status\n` +
          `cus_1,a@b.com,pro\n` + // short — no status cell
          `cus_2,b@b.com,pro,active\n`,
      ),
    );
    expect(out.rows).toHaveLength(2);
    // The short row's missing status soft-defaults to "active" for the join.
    expect(out.rows[0]?.externalCustomerId).toBe("cus_1");
    expect(out.rows[0]?.status).toBe("active");
    expect(out.rows[1]?.status).toBe("active");
  });

  it("Single valid row — parses cleanly", () => {
    const out = parseCsv(enc(`${HEADER}\n${ROW}\n`));
    expect(out.rows).toHaveLength(1);
    expect(out.totalRows).toBe(1);
    expect(out.malformedRows).toBe(0);
  });
});

describe("parser whitespace", () => {
  it("Whitespace around values (inner padding) is trimmed", () => {
    const csv = `${HEADER}\n  cus_1  , user@example.com , pro , active \n`;
    const out = parseCsv(enc(csv));
    expect(out.rows[0]?.externalCustomerId).toBe("cus_1");
    expect(out.rows[0]?.email).toBe("user@example.com");
    expect(out.rows[0]?.planCode).toBe("pro");
  });

  it("Header whitespace + casing — both normalized", () => {
    const csv = `  External_Customer_ID , Email , Plan_Code , Status \ncus_1,a@b.com,pro,active\n`;
    const out = parseCsv(enc(csv));
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]?.email).toBe("a@b.com");
  });
});

describe("parser BOM regression pin", () => {
  it("UTF-8 BOM (\\uFEFF) is stripped from the first header cell", () => {
    // Existing parser.test.ts has the canonical BOM test; this is a
    // regression-pin so the behavior cannot silently flip.
    const bom = "﻿";
    const csv = `${bom}${HEADER}\n${ROW}\n`;
    const out = parseCsv(enc(csv));
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]?.externalCustomerId).toBe("cus_1");
  });

  it("UTF-8 BOM inside cell values is also stripped (csv-parse default)", () => {
    // BOM at byte 0 is the canonical case; csv-parse with `bom: true` also
    // strips BOMs that appear at the start of any cell (e.g., copy-paste
    // from a BOM'd Excel cell into another). Pinning behavior — not a
    // bug, just documenting.
    const bom = "﻿";
    const csv = `${HEADER}\ncus_1,${bom}u@x.com,pro,active\n`;
    const out = parseCsv(enc(csv));
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]?.email).toBe("u@x.com");
  });
});

describe("parser column-order independence", () => {
  it("Columns reordered — values still bind to correct fields", () => {
    const csv = `status,plan_code,email,external_customer_id\nactive,pro,user@example.com,cus_1\n`;
    const out = parseCsv(enc(csv));
    expect(out.rows[0]?.status).toBe("active");
    expect(out.rows[0]?.planCode).toBe("pro");
    expect(out.rows[0]?.email).toBe("user@example.com");
    expect(out.rows[0]?.externalCustomerId).toBe("cus_1");
  });
});
