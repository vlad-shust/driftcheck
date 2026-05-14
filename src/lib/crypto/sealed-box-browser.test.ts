import { describe, it, expect } from "vitest";
import { encryptBytesBrowser } from "./sealed-box-browser";
import { decryptBytes, generateKeyPair } from "./sealed-box";

describe("encryptBytesBrowser", () => {
  it("round-trips through the server's libsodium decryptBytes (ABI compat)", async () => {
    const kp = await generateKeyPair();
    const plaintext = new TextEncoder().encode(
      "external_customer_id,email\ncust_0001,founder@acme.com\n",
    );
    const cipher = await encryptBytesBrowser(plaintext, kp.publicKeyBase64);
    const decrypted = await decryptBytes(
      cipher,
      kp.publicKeyBase64,
      kp.secretKeyBase64,
    );
    expect(new TextDecoder().decode(decrypted)).toBe(
      new TextDecoder().decode(plaintext),
    );
  });

  it("rejects a short public key with the same error shape as the server", async () => {
    const tooShort = Buffer.from(new Uint8Array(16)).toString("base64");
    await expect(
      encryptBytesBrowser(new Uint8Array([1, 2, 3]), tooShort),
    ).rejects.toThrow(/recipient public key has wrong length/);
  });

  it("produces different ciphertext on each call (ephemeral keypair)", async () => {
    const kp = await generateKeyPair();
    const msg = new TextEncoder().encode("same plaintext");
    const a = await encryptBytesBrowser(msg, kp.publicKeyBase64);
    const b = await encryptBytesBrowser(msg, kp.publicKeyBase64);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(false);
    expect(a.byteLength).toBeGreaterThanOrEqual(32 + 16);
  });
});
