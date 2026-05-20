// src/lib/csv/probe.test.ts
import { describe, expect, it } from "vitest";
import { parseDelimitedRows, probeCsvFile, probeText } from "./probe";

describe("parseDelimitedRows", () => {
  it("parses a simple header + rows", () => {
    const { rows, hitMaxRows } = parseDelimitedRows("a,b,c\n1,2,3\n", 10);
    expect(rows).toEqual([
      ["a", "b", "c"],
      ["1", "2", "3"],
    ]);
    expect(hitMaxRows).toBe(false);
  });

  it("stops after maxRows records", () => {
    const { rows, hitMaxRows } = parseDelimitedRows("h\nr1\nr2\nr3\n", 2);
    expect(rows).toEqual([["h"], ["r1"]]);
    expect(hitMaxRows).toBe(true);
  });

  it("handles quoted fields containing commas", () => {
    const { rows } = parseDelimitedRows('a,b\n"x,y",z\n', 10);
    expect(rows[1]).toEqual(["x,y", "z"]);
  });

  it("handles newlines embedded inside quoted fields", () => {
    const { rows } = parseDelimitedRows('a,b\n"line1\nline2",z\n', 10);
    expect(rows).toEqual([
      ["a", "b"],
      ["line1\nline2", "z"],
    ]);
  });

  it("handles escaped double-quotes", () => {
    const { rows } = parseDelimitedRows('a\n"he said ""hi"""\n', 10);
    expect(rows[1]).toEqual(['he said "hi"']);
  });

  it("handles CRLF line endings", () => {
    const { rows } = parseDelimitedRows("a,b\r\n1,2\r\n", 10);
    expect(rows).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("flushes a trailing record with no terminating newline", () => {
    const { rows } = parseDelimitedRows("a,b\n1,2", 10);
    expect(rows).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("skips blank lines between records", () => {
    const { rows } = parseDelimitedRows("a\n\n1\n\n2\n", 10);
    expect(rows).toEqual([["a"], ["1"], ["2"]]);
  });

  it("returns no rows for empty input", () => {
    expect(parseDelimitedRows("", 10).rows).toEqual([]);
  });
});

describe("probeText", () => {
  it("splits headers from sample rows", () => {
    const probe = probeText("id,email\n1,a@b.com\n2,c@d.com\n", false);
    expect(probe.headers).toEqual(["id", "email"]);
    expect(probe.samples).toEqual([
      ["1", "a@b.com"],
      ["2", "c@d.com"],
    ]);
    expect(probe.truncated).toBe(false);
  });

  it("caps samples at 3 rows", () => {
    const probe = probeText("h\n1\n2\n3\n4\n5\n", false);
    expect(probe.samples).toHaveLength(3);
  });

  it("pads ragged rows out to header width", () => {
    const probe = probeText("a,b,c\n1\n", false);
    expect(probe.samples[0]).toEqual(["1", "", ""]);
  });

  it("slices over-wide rows down to header width", () => {
    const probe = probeText("a,b\n1,2,3,4\n", false);
    expect(probe.samples[0]).toEqual(["1", "2"]);
  });

  it("strips a UTF-8 BOM from the header", () => {
    const probe = probeText("﻿id,email\n1,x\n", false);
    expect(probe.headers).toEqual(["id", "email"]);
  });

  it("drops a possibly-partial final row when truncated", () => {
    const probe = probeText("id,email\n1,a@b.com\n2,partial", true);
    expect(probe.samples).toEqual([["1", "a@b.com"]]);
  });

  it("keeps every row when truncated but all wanted rows were read", () => {
    const probe = probeText("h\n1\n2\n3\n4\n5\n", true);
    expect(probe.samples).toHaveLength(3);
  });

  it("caps long cell values at 80 chars", () => {
    const probe = probeText(`h\n${"x".repeat(200)}\n`, false);
    expect(probe.samples[0]?.[0]).toHaveLength(80);
  });
});

describe("probeCsvFile", () => {
  it("probes a small in-memory file", async () => {
    const file = new Blob(["id,email\n1,a@b.com\n"], { type: "text/csv" });
    const probe = await probeCsvFile(file);
    expect(probe.headers).toEqual(["id", "email"]);
    expect(probe.samples).toEqual([["1", "a@b.com"]]);
    expect(probe.truncated).toBe(false);
  });
});
