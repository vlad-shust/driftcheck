// src/lib/email/trial-welcome.test.tsx
import { describe, expect, it } from "vitest";
import { render } from "@react-email/render";
import {
  TrialWelcomeEmail,
  type TrialWelcomeEmailProps,
} from "./trial-welcome";

function stripComments(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, "");
}

const baseProps: TrialWelcomeEmailProps = {
  // Use a fixed UTC date so the formatted string is stable across timezones.
  trialEndsAt: new Date(Date.UTC(2026, 5, 3)), // 2026-06-03
  accountUrl: "https://driftcheck.io/account",
};

describe("TrialWelcomeEmail", () => {
  it("HTML: headline + trial-end date + account CTA + nightly cron mention", async () => {
    const raw = await render(TrialWelcomeEmail(baseProps), { plainText: false });
    const html = stripComments(raw);
    expect(html).toContain("Your trial is live.");
    expect(html).toContain("Jun 3, 2026");
    expect(html).toContain("$29 / month");
    expect(html).toContain("06:00 UTC");
    expect(html).toContain("Open your dashboard");
    expect(raw).toContain("https://driftcheck.io/account");
  });

  it("plaintext: still carries the dashboard URL + key dates", async () => {
    const text = await render(TrialWelcomeEmail(baseProps), { plainText: true });
    // Headline punctuation can drift through plaintext renderers; just
    // assert on the supporting facts a user would scan for.
    expect(text).toContain("Jun 3, 2026");
    expect(text).toContain("06:00 UTC");
    expect(text).toContain("$29 / month");
    expect(text).toContain("https://driftcheck.io/account");
  });
});
