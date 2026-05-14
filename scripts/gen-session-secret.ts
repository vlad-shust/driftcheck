// scripts/gen-session-secret.ts
//
// One-shot: prints a base64-encoded 32-byte random secret ready to paste
// into `.env.local` as SESSION_COOKIE_SECRET. Run with:
//   npm run gen-session-secret
//
// IMPORTANT: do NOT commit the output. Rotating this key invalidates all
// existing sessions (users will need to re-auth via Customer Portal).

import { randomBytes } from "node:crypto";

function main(): void {
  const secret = randomBytes(32).toString("base64");
  process.stdout.write(
    [
      "# Add to .env.local. Do NOT commit.",
      `SESSION_COOKIE_SECRET=${secret}`,
      "",
    ].join("\n"),
  );
}

main();
