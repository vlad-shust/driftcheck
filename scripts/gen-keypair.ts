// scripts/gen-keypair.ts
//
// One-shot: prints a Curve25519 keypair as base64 strings ready to paste
// into `.env.local`. Run with: `npm run gen-keypair`
//
// IMPORTANT: do NOT commit the output. The private key is the master key
// that decrypts every customer's stored Stripe restricted key.

import { generateKeyPair } from "../src/lib/crypto/sealed-box";

async function main(): Promise<void> {
  const kp = await generateKeyPair();
  process.stdout.write(
    [
      "# Add these to .env.local. Do NOT commit.",
      `LIBSODIUM_RECIPIENT_PUBLIC_KEY=${kp.publicKeyBase64}`,
      `LIBSODIUM_RECIPIENT_SECRET_KEY=${kp.secretKeyBase64}`,
      "",
    ].join("\n"),
  );
}

main().catch((err: unknown) => {
  // eslint-disable-next-line no-console
  console.error(err);
  process.exit(1);
});
