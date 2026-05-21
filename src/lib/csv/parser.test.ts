// src/lib/csv/parser.test.ts
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CsvParseError, parseCsv } from "./parser";

function buf(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}

const HEADER =
  "external_customer_id,email,plan_code,status,current_period_end,created_at\n";

describe("parseCsv — happy path", () => {
  it("parses the 200-row fixture without errors", () => {
    const file = readFileSync(
      resolve(__dirname, "../../../tests/fixtures/sample-app-db.csv"),
    );
    const out = parseCsv(file);
    expect(out.totalRows).toBe(200);
    expect(out.malformedRows).toBe(0);
    expect(out.malformedPct).toBe(0);
    expect(out.rows).toHaveLength(200);
    expect(out.rows[0]?.externalCustomerId).toBe("cust_internal_0001");
    // email is lowercased
    expect(out.rows[0]?.email).toBe("user0001@example-01.com");
  });

  it("accepts case-insensitive, order-insensitive headers", () => {
    const csv = buf(
      "Email,Status,Plan_Code,External_Customer_ID\nA@B.C,Active,pro,cust_1\n",
    );
    const out = parseCsv(csv);
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]?.email).toBe("a@b.c");
    expect(out.rows[0]?.status).toBe("active");
  });

  it("strips a UTF-8 BOM from the header", () => {
    const csv = new Uint8Array([
      0xef, 0xbb, 0xbf,
      ...new TextEncoder().encode(
        HEADER + "cust_1,a@b.c,pro,active,,\n",
      ),
    ]);
    const out = parseCsv(csv);
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]?.externalCustomerId).toBe("cust_1");
  });
});

describe("parseCsv — malformed gate", () => {
  it("throws CsvParseError when >=5% of rows are malformed", () => {
    // 20 rows, 1 with bad email — that's 5% exactly → throws.
    const lines = ["external_customer_id,email,plan_code,status"];
    for (let i = 1; i <= 19; i++) {
      lines.push(`cust_${i},user${i}@x.io,pro,active`);
    }
    lines.push("cust_20,not-an-email,pro,active");
    const csv = buf(lines.join("\n") + "\n");
    expect(() => parseCsv(csv)).toThrow(CsvParseError);
  });

  it("warns and continues when <5% of rows are malformed", () => {
    // 100 rows, 1 with bad email = 1% → process.
    const lines = ["external_customer_id,email,plan_code,status"];
    for (let i = 1; i <= 99; i++) {
      lines.push(`cust_${i},user${i}@x.io,pro,active`);
    }
    lines.push("cust_100,not-an-email,pro,active");
    const csv = buf(lines.join("\n") + "\n");
    const out = parseCsv(csv);
    expect(out.totalRows).toBe(100);
    expect(out.malformedRows).toBe(1);
    expect(out.rows).toHaveLength(99);
    expect(
      out.warnings.some((w) => w.field === "email" && w.row === 100),
    ).toBe(true);
  });

  it("throws on missing required headers", () => {
    const csv = buf("email,plan_code,status\na@b.c,pro,active\n");
    expect(() => parseCsv(csv)).toThrow(/Missing required headers/);
  });

  it("warns on unknown columns but does not fail", () => {
    const csv = buf(
      "external_customer_id,email,plan_code,status,foo_bar\ncust_1,a@b.c,pro,active,extra\n",
    );
    const out = parseCsv(csv);
    expect(out.rows).toHaveLength(1);
    expect(
      out.warnings.some((w) => w.field === "foo_bar"),
    ).toBe(true);
  });
});

describe("parseCsv — value normalization", () => {
  it("falls back unknown status to active and warns", () => {
    const csv = buf(
      "external_customer_id,email,plan_code,status\ncust_1,a@b.c,pro,zombie\n",
    );
    const out = parseCsv(csv);
    expect(out.rows[0]?.status).toBe("active");
    expect(
      out.warnings.some((w) => w.field === "status" && w.row === 1),
    ).toBe(true);
  });

  it("parses ISO and epoch dates", () => {
    const csv = buf(
      "external_customer_id,email,plan_code,status,current_period_end,created_at\n" +
        "cust_1,a@b.c,pro,active,2026-05-15T00:00:00Z,1735689600\n",
    );
    const out = parseCsv(csv);
    expect(out.rows[0]?.currentPeriodEnd?.toISOString()).toBe(
      "2026-05-15T00:00:00.000Z",
    );
    expect(out.rows[0]?.createdAt?.toISOString()).toBe(
      "2025-01-01T00:00:00.000Z",
    );
  });

  it("warns on un-parseable date strings (non-required field)", () => {
    const csv = buf(
      "external_customer_id,email,plan_code,status,current_period_end\n" +
        "cust_1,a@b.c,pro,active,not-a-date\n",
    );
    const out = parseCsv(csv);
    expect(out.rows).toHaveLength(1); // not malformed (date is optional)
    expect(out.malformedRows).toBe(0);
    expect(
      out.warnings.some((w) => w.field === "current_period_end"),
    ).toBe(true);
  });

  it("rejects oversize files (>10MB)", () => {
    const big = new Uint8Array(10 * 1024 * 1024 + 1);
    expect(() => parseCsv(big)).toThrow(CsvParseError);
  });
});

describe("parseCsv — is_payment_failed boolean column (D6)", () => {
  const HEADER_WITH_IPF =
    "external_customer_id,email,plan_code,status,is_payment_failed\n";

  it("parses true/false values into isPaymentFailed", () => {
    const csv = buf(
      HEADER_WITH_IPF +
        "cust_1,a@b.c,pro,active,true\n" +
        "cust_2,b@b.c,pro,active,false\n",
    );
    const out = parseCsv(csv);
    expect(out.rows).toHaveLength(2);
    expect(out.rows[0]?.isPaymentFailed).toBe(true);
    expect(out.rows[1]?.isPaymentFailed).toBe(false);
    expect(out.warnings.filter((w) => w.field === "is_payment_failed")).toHaveLength(0);
  });

  it("treats missing/blank values as undefined (column omitted)", () => {
    const csv = buf(
      HEADER_WITH_IPF +
        "cust_1,a@b.c,pro,active,\n" +
        "cust_2,b@b.c,pro,active,   \n",
    );
    const out = parseCsv(csv);
    expect(out.rows).toHaveLength(2);
    expect(out.rows[0]?.isPaymentFailed).toBeUndefined();
    expect(out.rows[1]?.isPaymentFailed).toBeUndefined();
  });

  it("emits a soft warning on malformed boolean and leaves field undefined", () => {
    const csv = buf(HEADER_WITH_IPF + "cust_1,a@b.c,pro,active,maybe\n");
    const out = parseCsv(csv);
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]?.isPaymentFailed).toBeUndefined();
    expect(
      out.warnings.find((w) => w.field === "is_payment_failed")?.message,
    ).toBe("not a boolean");
    // Soft: not counted as malformed (status/email still valid)
    expect(out.malformedRows).toBe(0);
  });

  it("is absent from rows when the column is missing entirely", () => {
    // Use the original required-only header — no is_payment_failed at all.
    const csv = buf(HEADER + "cust_1,a@b.c,pro,active,,\n");
    const out = parseCsv(csv);
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]?.isPaymentFailed).toBeUndefined();
  });
});

describe("parseCsv — PII scrub on warnings (R2 regression)", () => {
  it("never echoes raw user-supplied values inside ParseWarning.message", () => {
    // Each row exercises a different validation path that previously
    // interpolated the raw value into the message string.
    const csv = buf(
      "external_customer_id,email,plan_code,status,current_period_end,created_at,is_trial,mrr_cents\n" +
        // row 1: bad email shape (rare-but-known PII shape we must NOT log)
        "cust_a,evil@x.io-not-valid-shape,pro,active,,,\n" +
        // row 2: unknown status
        "cust_b,b@x.io,pro,zombie_status,,,\n" +
        // row 3: bad current_period_end
        "cust_c,c@x.io,pro,active,not-a-date,,\n" +
        // row 4: bad created_at
        "cust_d,d@x.io,pro,active,,not-a-date-either,,\n" +
        // row 5: bad is_trial
        "cust_e,e@x.io,pro,active,,,maybe,\n" +
        // row 6: bad mrr_cents
        "cust_f,f@x.io,pro,active,,,,123.45-not-int\n",
    );
    const out = parseCsv(csv);
    const allMessages = out.warnings.map((w) => w.message).join("\n");
    // Each raw value below was previously interpolated into messages.
    for (const raw of [
      "evil@x.io-not-valid-shape",
      "zombie_status",
      "not-a-date",
      "not-a-date-either",
      "maybe",
      "123.45-not-int",
    ]) {
      expect(allMessages).not.toContain(raw);
    }
  });
});

describe("parseCsv — date sanity range (C8)", () => {
  it("rejects 10-digit numeric IDs misparsed as 2009 epoch seconds", () => {
    // 1234567890 → 2009-02-13. Below the 2020 floor → undefined + warning.
    const csv = [
      "external_customer_id,email,plan_code,status,current_period_end",
      "cust_a,a@x.io,pro,active,1234567890",
    ].join("\n");
    const result = parseCsv(new TextEncoder().encode(csv));
    expect(result.rows[0]?.currentPeriodEnd).toBeUndefined();
    expect(
      result.warnings.some(
        (w) => w.field === "current_period_end" && /not a parseable/.test(w.message),
      ),
    ).toBe(true);
  });

  it("accepts a 10-digit epoch in the sane range (e.g., 2033)", () => {
    // 2000000000 → 2033-05-18.
    const csv = [
      "external_customer_id,email,plan_code,status,current_period_end",
      "cust_a,a@x.io,pro,active,2000000000",
    ].join("\n");
    const result = parseCsv(new TextEncoder().encode(csv));
    expect(result.rows[0]?.currentPeriodEnd).toBeInstanceOf(Date);
    const year = result.rows[0]?.currentPeriodEnd?.getUTCFullYear();
    expect(year).toBe(2033);
  });

  it("still parses ISO-8601 strings inside the sane range", () => {
    const csv = [
      "external_customer_id,email,plan_code,status,current_period_end",
      "cust_a,a@x.io,pro,active,2026-04-30T00:00:00Z",
    ].join("\n");
    const result = parseCsv(new TextEncoder().encode(csv));
    expect(result.rows[0]?.currentPeriodEnd?.toISOString()).toBe(
      "2026-04-30T00:00:00.000Z",
    );
  });
});

describe("parseCsv — duplicate-key warnings (C4)", () => {
  it("emits a warning when N>1 rows share the same email", () => {
    const csv = [
      "external_customer_id,email,plan_code,status",
      "cust_a,shared@x.io,pro,active",
      "cust_b,shared@x.io,pro,canceled",
    ].join("\n");
    const result = parseCsv(new TextEncoder().encode(csv));
    expect(result.rows).toHaveLength(2);
    const dupWarning = result.warnings.find(
      (w) => w.field === "email" && /share the same email/.test(w.message),
    );
    expect(dupWarning).toBeDefined();
    expect(dupWarning?.message).toContain("2");
  });

  it("emits a warning when N>1 rows share the same external_customer_id", () => {
    const csv = [
      "external_customer_id,email,plan_code,status",
      "cust_dup,a@x.io,pro,active",
      "cust_dup,b@x.io,pro,active",
    ].join("\n");
    const result = parseCsv(new TextEncoder().encode(csv));
    expect(result.rows).toHaveLength(2);
    const dupWarning = result.warnings.find(
      (w) =>
        w.field === "external_customer_id" &&
        /share the same external_customer_id/.test(w.message),
    );
    expect(dupWarning).toBeDefined();
  });

  it("does NOT emit duplicate-key warnings for a clean CSV with all unique rows", () => {
    const csv = [
      "external_customer_id,email,plan_code,status",
      "cust_a,a@x.io,pro,active",
      "cust_b,b@x.io,pro,active",
    ].join("\n");
    const result = parseCsv(new TextEncoder().encode(csv));
    const dupWarnings = result.warnings.filter((w) =>
      /share the same/.test(w.message),
    );
    expect(dupWarnings).toEqual([]);
  });
});

describe("parseCsv — column mapping", () => {
  const NONCANONICAL =
    "customer_uuid,user_email,tier,subscription_state\n" +
    "cust_1,a@b.com,pro,active\n";

  it("renames source headers to canonical fields", () => {
    const out = parseCsv(buf(NONCANONICAL), {
      customer_uuid: "external_customer_id",
      user_email: "email",
      tier: "plan_code",
      subscription_state: "status",
    });
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]?.externalCustomerId).toBe("cust_1");
    expect(out.rows[0]?.email).toBe("a@b.com");
    expect(out.rows[0]?.planCode).toBe("pro");
    expect(out.rows[0]?.status).toBe("active");
  });

  it("throws on the same CSV without a mapping", () => {
    expect(() => parseCsv(buf(NONCANONICAL))).toThrow(CsvParseError);
  });

  it("matches source headers case-insensitively", () => {
    const csv = buf(
      "Customer_UUID,User_Email,Tier,Subscription_State\n" +
        "cust_1,a@b.com,pro,active\n",
    );
    const out = parseCsv(csv, {
      customer_uuid: "external_customer_id",
      user_email: "email",
      tier: "plan_code",
      subscription_state: "status",
    });
    expect(out.rows[0]?.externalCustomerId).toBe("cust_1");
  });

  it("ignores mapping entries whose target is not a canonical field", () => {
    expect(() =>
      parseCsv(buf(NONCANONICAL), {
        customer_uuid: "made_up_field",
        user_email: "email",
        tier: "plan_code",
        subscription_state: "status",
      }),
    ).toThrow(/external_customer_id/);
  });

  it("can map an optional field", () => {
    const csv = buf(
      "external_customer_id,email,plan_code,status,renews\n" +
        "cust_1,a@b.com,pro,active,2026-07-01\n",
    );
    const out = parseCsv(csv, { renews: "current_period_end" });
    expect(out.rows[0]?.currentPeriodEnd).toBeInstanceOf(Date);
  });

  it("throws when two columns are mapped to the same canonical field", () => {
    const csv = buf("col_a,col_b\n1,2\n");
    expect(() =>
      parseCsv(csv, { col_a: "email", col_b: "email" }),
    ).toThrow(/duplicate/i);
  });

  it("throws when a mapped column collides with an existing literal column", () => {
    const csv = buf(
      "external_customer_id,email,plan_code,status,alt\n" +
        "c1,a@b.com,pro,active,x@y.com\n",
    );
    expect(() => parseCsv(csv, { alt: "email" })).toThrow(/duplicate/i);
  });
});
