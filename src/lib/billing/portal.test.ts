// src/lib/billing/portal.test.ts
import { describe, expect, it } from "vitest";
import { statusBlocksNewCheckout } from "./portal";
import type { Subscription } from "@/lib/db/schema";

describe("statusBlocksNewCheckout (G02 double-billing guard)", () => {
  it("blocks a new checkout for every status Stripe still honors", () => {
    const live: Subscription["status"][] = [
      "active",
      "trialing",
      "past_due",
      "unpaid",
    ];
    for (const status of live) {
      expect(statusBlocksNewCheckout(status)).toBe(true);
    }
  });

  it("allows a fresh subscribe once the prior subscription is terminal", () => {
    const terminal: Subscription["status"][] = [
      "canceled",
      "incomplete",
      "incomplete_expired",
      "paused",
    ];
    for (const status of terminal) {
      expect(statusBlocksNewCheckout(status)).toBe(false);
    }
  });
});
