// src/lib/rate-limit/token-bucket.test.ts
import { describe, expect, it } from "vitest";
import { createBucket } from "./token-bucket";

describe("createBucket", () => {
  it("allows consuming up to capacity, then blocks", () => {
    const b = createBucket({ capacity: 3, refillPerSec: 0 });
    expect(b.tryConsume("a")).toBe(true);
    expect(b.tryConsume("a")).toBe(true);
    expect(b.tryConsume("a")).toBe(true);
    expect(b.tryConsume("a")).toBe(false);
  });

  it("refills tokens over time", () => {
    let now = 1000;
    const b = createBucket(
      { capacity: 3, refillPerSec: 1 },
      () => now,
    );
    expect(b.tryConsume("k")).toBe(true);
    expect(b.tryConsume("k")).toBe(true);
    expect(b.tryConsume("k")).toBe(true);
    expect(b.tryConsume("k")).toBe(false);
    now += 1500; // 1.5s passes -> 1.5 tokens (capped at unused capacity)
    expect(b.tryConsume("k")).toBe(true);
    expect(b.tryConsume("k")).toBe(false);
  });

  it("isolates keys", () => {
    const b = createBucket({ capacity: 1, refillPerSec: 0 });
    expect(b.tryConsume("a")).toBe(true);
    expect(b.tryConsume("a")).toBe(false);
    expect(b.tryConsume("b")).toBe(true);
  });

  it("does not over-fill past capacity", () => {
    let now = 1000;
    const b = createBucket(
      { capacity: 2, refillPerSec: 10 },
      () => now,
    );
    now += 60_000;
    expect(b.peek("k")).toBe(2);
  });

  it("supports cost > 1", () => {
    const b = createBucket({ capacity: 5, refillPerSec: 0 });
    expect(b.tryConsume("k", 3)).toBe(true);
    expect(b.tryConsume("k", 3)).toBe(false);
    expect(b.tryConsume("k", 2)).toBe(true);
  });
});
