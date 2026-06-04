import { describe, expect, it, vi } from "vitest";
import type { Db } from "@/lib/db/client";
import { resolveUserIdByEmail } from "./resolve-user";

function fakeDb(returnRows: { id: string }[]) {
  const returning = vi.fn(async () => returnRows);
  const onConflictDoUpdate = vi.fn(() => ({ returning }));
  const values = vi.fn(() => ({ onConflictDoUpdate }));
  const insert = vi.fn(() => ({ values }));
  return { db: { insert } as unknown as Db, values };
}

describe("resolveUserIdByEmail", () => {
  it("normalizes the email and returns the upserted id", async () => {
    const { db, values } = fakeDb([{ id: "user-1" }]);
    const id = await resolveUserIdByEmail("  Founder@Example.COM ", { db });
    expect(id).toBe("user-1");
    expect(values).toHaveBeenCalledWith({ email: "founder@example.com" });
  });

  it("throws if the upsert returns no row (structurally impossible)", async () => {
    const { db } = fakeDb([]);
    await expect(resolveUserIdByEmail("a@b.com", { db })).rejects.toThrow();
  });
});
