// src/lib/util/chunk.test.ts
import { describe, expect, it } from "vitest";
import { chunk } from "./chunk";

describe("chunk", () => {
  it("splits into batches of size N with a smaller final batch", () => {
    expect(chunk([1, 2, 3, 4, 5, 6, 7], 3)).toEqual([
      [1, 2, 3],
      [4, 5, 6],
      [7],
    ]);
  });

  it("returns a single batch when arr.length <= size", () => {
    expect(chunk([1, 2], 5)).toEqual([[1, 2]]);
  });

  it("returns [] for empty input", () => {
    expect(chunk([], 10)).toEqual([]);
  });

  it("throws on size <= 0", () => {
    expect(() => chunk([1, 2], 0)).toThrow(/chunk size/);
    expect(() => chunk([1, 2], -1)).toThrow();
  });
});
