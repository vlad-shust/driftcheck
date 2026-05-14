// src/lib/auth/identity.test.ts

import { describe, expect, it } from "vitest";
import { getCurrentUser, requireUser, UnauthorizedError } from "./identity";
import { UserId } from "@/lib/types/brand";
import type { Db } from "@/lib/db/client";
import type { User } from "@/lib/db/schema";

const UID = UserId("00000000-0000-0000-0000-000000000001");

function fakeUserRow(): User {
  return {
    id: UID,
    email: "test@example.com",
    lastLoginAt: null,
    createdAt: new Date(),
  };
}

function fakeDb(rows: User[]): Db {
  // Minimal stub of the drizzle query chain used by getCurrentUser:
  //   db.select().from(users).where(...).limit(1)
  const chain = {
    from: () => chain,
    where: () => chain,
    limit: () => Promise.resolve(rows),
  };
  return {
    select: () => chain,
  } as unknown as Db;
}

describe("getCurrentUser", () => {
  it("returns null when no session cookie", async () => {
    const db = fakeDb([]);
    const out = await getCurrentUser({
      db,
      readSession: () => Promise.resolve(null),
    });
    expect(out).toBeNull();
  });

  it("returns the user row for a valid session", async () => {
    const row = fakeUserRow();
    const out = await getCurrentUser({
      db: fakeDb([row]),
      readSession: () => Promise.resolve({ userId: UID }),
    });
    expect(out?.id).toBe(UID);
  });

  it("returns null when the session uid no longer exists in DB", async () => {
    const out = await getCurrentUser({
      db: fakeDb([]),
      readSession: () => Promise.resolve({ userId: UID }),
    });
    expect(out).toBeNull();
  });
});

describe("requireUser", () => {
  it("throws UnauthorizedError when no session", async () => {
    await expect(
      requireUser({
        db: fakeDb([]),
        readSession: () => Promise.resolve(null),
      }),
    ).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it("returns the user row when session valid", async () => {
    const row = fakeUserRow();
    const out = await requireUser({
      db: fakeDb([row]),
      readSession: () => Promise.resolve({ userId: UID }),
    });
    expect(out.id).toBe(UID);
  });
});

describe("UnauthorizedError", () => {
  it("has a stable name for instanceof checks", () => {
    const e = new UnauthorizedError();
    expect(e.name).toBe("UnauthorizedError");
    expect(e instanceof UnauthorizedError).toBe(true);
    expect(e instanceof Error).toBe(true);
  });
});

// `getWorkspaceForUser` is exercised end-to-end via Spec 6 /account tests.
// Mocking the multi-step query chain (from → where AND clauses → orderBy →
// limit) for a unit test is brittle and low-value vs an integration test.
