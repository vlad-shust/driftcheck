// src/lib/email/subscription-active.test.tsx
import { describe, expect, it } from "vitest";
import { render } from "@react-email/render";
import {
  SubscriptionActiveEmail,
  type SubscriptionActiveEmailProps,
} from "./subscription-active";

function stripComments(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, "");
}

const baseProps: SubscriptionActiveEmailProps = {
  nextBillAt: new Date(Date.UTC(2026, 5, 17)), // 2026-06-17
  accountUrl: "https://driftcheck.io/account",
};

describe("SubscriptionActiveEmail", () => {
  it("HTML: subscribed headline + first charge date + dashboard CTA", async () => {
    const raw = await render(SubscriptionActiveEmail(baseProps), {
      plainText: false,
    });
    const html = stripComments(raw);
    expect(html).toContain("You");
    expect(html).toContain("subscribed");
    expect(html).toContain("Jun 17, 2026");
    expect(html).toContain("$29 / month");
    expect(html).toContain("Open your dashboard");
    expect(raw).toContain("https://driftcheck.io/account");
  });

  it("falls back gracefully when nextBillAt is null", async () => {
    const raw = await render(
      SubscriptionActiveEmail({ ...baseProps, nextBillAt: null }),
      { plainText: false },
    );
    const html = stripComments(raw);
    expect(html).toContain("next billing cycle");
    // Specific date string from baseProps should NOT leak through.
    expect(html).not.toContain("Jun 17, 2026");
  });
});
