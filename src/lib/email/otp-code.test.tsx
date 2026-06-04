import { describe, expect, it } from "vitest";
import { render } from "@react-email/render";
import { OtpCodeEmail } from "./otp-code";

describe("OtpCodeEmail", () => {
  it("renders the code, the expiry note, and no clickable code link", async () => {
    const html = await render(OtpCodeEmail({ code: "428193" }), {
      plainText: false,
    });
    expect(html).toContain("428193");
    expect(html).toContain("sign-in code");
    expect(html).toContain("10 minutes");
    // The code must be plain text, never an href (scanner-proof).
    expect(html).not.toContain('href="428193"');
    expect(html).not.toMatch(/href="[^"]*428193/);
  });
});
