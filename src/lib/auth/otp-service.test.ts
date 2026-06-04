import { describe, expect, it, vi } from "vitest";
import type { Db } from "@/lib/db/client";
import { requestOtp, verifyOtp } from "./otp-service";
import { hashOtpCode } from "./otp";

const NOW = 1_000_000_000_000;
const now = (): number => NOW;
const allow = { tryConsume: () => true };
const deny = { tryConsume: () => false };

interface OtpRow {
  id: string;
  email: string;
  codeHash: string;
  expiresAt: Date;
  attempts: number;
  consumedAt: Date | null;
  createdAt: Date;
}

// Minimal drizzle-shaped fake. insert().values() is awaitable AND exposes
// onConflictDoUpdate().returning() (the resolve-user upsert path). update()
// .set().where() is awaitable (attempt increment) AND exposes .returning()
// (the single-use consume). select chain resolves the given rows.
function makeFakeDb(opts: {
  selectRows?: OtpRow[];
  bumpRows?: { id: string }[];
  consumeRows?: { id: string }[];
  resolveRows?: { id: string }[];
}): Db {
  const selectRows = opts.selectRows ?? [];
  const bumpRows = opts.bumpRows ?? [{ id: "otp-1" }];
  const consumeRows = opts.consumeRows ?? [{ id: "otp-1" }];
  const resolveRows = opts.resolveRows ?? [{ id: "user-1" }];

  // verifyOtp issues two update().returning() calls in order: (1) the atomic
  // attempt-increment (the cap gate), then (2) the single-use consume. Hand
  // back bumpRows then consumeRows so each can be steered independently.
  let updateReturningCalls = 0;

  const db = {
    insert: () => ({
      values: () => ({
        then: (onF: (v: unknown) => unknown, onR?: (e: unknown) => unknown) =>
          Promise.resolve(undefined).then(onF, onR),
        onConflictDoUpdate: () => ({ returning: async () => resolveRows }),
      }),
    }),
    select: () => ({
      from: () => ({
        where: () => ({
          orderBy: () => ({ limit: async () => selectRows }),
        }),
      }),
    }),
    update: () => ({
      set: () => ({
        where: () => ({
          then: (onF: (v: unknown) => unknown, onR?: (e: unknown) => unknown) =>
            Promise.resolve(undefined).then(onF, onR),
          returning: async () => {
            updateReturningCalls += 1;
            return updateReturningCalls === 1 ? bumpRows : consumeRows;
          },
        }),
      }),
    }),
  };
  return db as unknown as Db;
}

function row(over: Partial<OtpRow> = {}): OtpRow {
  return {
    id: "otp-1",
    email: "a@b.com",
    codeHash: hashOtpCode("123456"),
    expiresAt: new Date(NOW + 60_000),
    attempts: 0,
    consumedAt: null,
    createdAt: new Date(NOW - 1_000),
    ...over,
  };
}

describe("requestOtp", () => {
  it("returns generic ok for a malformed email without sending or inserting", async () => {
    const send = vi.fn(async () => undefined);
    const res = await requestOtp(
      { email: "not-an-email", ip: "1.1.1.1" },
      { db: makeFakeDb({}), emailBucket: allow, ipBucket: allow, send },
    );
    expect(res).toEqual({ kind: "ok" });
    expect(send).not.toHaveBeenCalled();
  });

  it("rate_limited when the IP bucket is exhausted", async () => {
    const send = vi.fn(async () => undefined);
    const res = await requestOtp(
      { email: "a@b.com", ip: "1.1.1.1" },
      { db: makeFakeDb({}), emailBucket: allow, ipBucket: deny, send },
    );
    expect(res).toEqual({ kind: "rate_limited" });
    expect(send).not.toHaveBeenCalled();
  });

  it("sends the generated code on the happy path", async () => {
    const send = vi.fn(async () => undefined);
    const res = await requestOtp(
      { email: "Founder@Example.com", ip: "1.1.1.1" },
      {
        db: makeFakeDb({}),
        emailBucket: allow,
        ipBucket: allow,
        send,
        generateCode: () => "123456",
        now,
      },
    );
    expect(res).toEqual({ kind: "ok" });
    expect(send).toHaveBeenCalledWith({ to: "founder@example.com", code: "123456" });
  });
});

describe("verifyOtp", () => {
  it("ok on a matching, fresh, unconsumed code → resolves userId", async () => {
    const db = makeFakeDb({
      selectRows: [row()],
      consumeRows: [{ id: "otp-1" }],
      resolveRows: [{ id: "user-1" }],
    });
    const res = await verifyOtp({ email: "a@b.com", code: "123456" }, { db, now });
    expect(res).toEqual({ kind: "ok", userId: "user-1" });
  });

  it("invalid when no unconsumed row exists", async () => {
    const db = makeFakeDb({ selectRows: [] });
    expect(await verifyOtp({ email: "a@b.com", code: "123456" }, { db, now })).toEqual({
      kind: "invalid",
    });
  });

  it("expired when the code is past its TTL", async () => {
    const db = makeFakeDb({ selectRows: [row({ expiresAt: new Date(NOW - 1) })] });
    expect(await verifyOtp({ email: "a@b.com", code: "123456" }, { db, now })).toEqual({
      kind: "expired",
    });
  });

  it("locked when the attempt cap is already reached", async () => {
    const db = makeFakeDb({ selectRows: [row({ attempts: 5 })] });
    expect(await verifyOtp({ email: "a@b.com", code: "123456" }, { db, now })).toEqual({
      kind: "locked",
    });
  });

  it("locked when the atomic increment loses the cap race (0 rows) — even with the correct code", async () => {
    // Snapshot says under the cap, but the conditional UPDATE matches 0 rows (a
    // concurrent verify already drove attempts to the cap). The guess — even the
    // CORRECT one — must not be accepted. This is the TOCTOU guard.
    const db = makeFakeDb({ selectRows: [row({ attempts: 4 })], bumpRows: [] });
    expect(await verifyOtp({ email: "a@b.com", code: "123456" }, { db, now })).toEqual({
      kind: "locked",
    });
  });

  it("invalid on a wrong code (below the cap)", async () => {
    const db = makeFakeDb({ selectRows: [row({ attempts: 1 })] });
    expect(await verifyOtp({ email: "a@b.com", code: "000000" }, { db, now })).toEqual({
      kind: "invalid",
    });
  });

  it("locked when the last allowed attempt is a wrong code", async () => {
    const db = makeFakeDb({ selectRows: [row({ attempts: 4 })] });
    expect(await verifyOtp({ email: "a@b.com", code: "000000" }, { db, now })).toEqual({
      kind: "locked",
    });
  });

  it("invalid when the single-use consume loses the race (0 rows)", async () => {
    const db = makeFakeDb({ selectRows: [row()], consumeRows: [] });
    expect(await verifyOtp({ email: "a@b.com", code: "123456" }, { db, now })).toEqual({
      kind: "invalid",
    });
  });

  it("invalid on a non-6-digit code without touching the db", async () => {
    const db = makeFakeDb({ selectRows: [row()] });
    expect(await verifyOtp({ email: "a@b.com", code: "12" }, { db, now })).toEqual({
      kind: "invalid",
    });
  });

  it("rate_limited when the verify IP bucket is exhausted (before any DB read)", async () => {
    const db = makeFakeDb({ selectRows: [row()] });
    const res = await verifyOtp(
      { email: "a@b.com", code: "123456", ip: "9.9.9.9" },
      { db, now, ipBucket: deny },
    );
    expect(res).toEqual({ kind: "rate_limited" });
  });
});

describe("hardening fixes", () => {
  it("requestOtp invalidates prior live codes BEFORE inserting the new one", async () => {
    const ops: string[] = [];
    const db = {
      update: () => ({
        set: () => ({
          where: () => {
            ops.push("invalidate");
            return Promise.resolve(undefined);
          },
        }),
      }),
      insert: () => ({
        values: () => {
          ops.push("insert");
          return Promise.resolve(undefined);
        },
      }),
    } as unknown as Db;
    const send = vi.fn(async () => undefined);
    const res = await requestOtp(
      { email: "a@b.com", ip: "1.1.1.1" },
      { db, emailBucket: allow, ipBucket: allow, send, generateCode: () => "123456", now },
    );
    expect(res).toEqual({ kind: "ok" });
    expect(ops).toEqual(["invalidate", "insert"]);
    expect(send).toHaveBeenCalledWith({ to: "a@b.com", code: "123456" });
  });

  it("requestOtp still returns ok if the DB write throws (generic degradation)", async () => {
    const db = {
      update: () => ({ set: () => ({ where: async () => undefined }) }),
      insert: () => ({
        values: () => {
          throw new Error("db down");
        },
      }),
    } as unknown as Db;
    const res = await requestOtp(
      { email: "a@b.com", ip: "1.1.1.1" },
      { db, emailBucket: allow, ipBucket: allow, send: vi.fn(async () => undefined), generateCode: () => "1", now },
    );
    expect(res).toEqual({ kind: "ok" });
  });

  it("verifyOtp resolves the user BEFORE consuming — a resolve failure doesn't burn the code", async () => {
    const returningCalls: string[] = [];
    const db = {
      select: () => ({
        from: () => ({
          where: () => ({ orderBy: () => ({ limit: async () => [row()] }) }),
        }),
      }),
      update: () => ({
        set: () => ({
          where: () => ({
            then: (f: (v: unknown) => unknown, r?: (e: unknown) => unknown) =>
              Promise.resolve(undefined).then(f, r),
            returning: async () => {
              returningCalls.push("update");
              return [{ id: "otp-1" }];
            },
          }),
        }),
      }),
      insert: () => ({
        values: () => ({
          onConflictDoUpdate: () => ({
            returning: () => {
              throw new Error("resolve failed");
            },
          }),
        }),
      }),
    } as unknown as Db;
    await expect(
      verifyOtp({ email: "a@b.com", code: "123456" }, { db, now }),
    ).rejects.toThrow();
    // Only the atomic attempt-increment ran its returning(); the single-use
    // consume never did (resolve threw first), so a valid code wasn't burned.
    expect(returningCalls).toEqual(["update"]);
  });
});
