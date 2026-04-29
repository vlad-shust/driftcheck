// src/lib/crypto/sealed-box.test.ts
import { describe, expect, it } from "vitest";
import {
  decryptBytes,
  decryptString,
  encryptBytes,
  encryptString,
  generateKeyPair,
} from "./sealed-box";

describe("sealed-box", () => {
  it("encrypts and decrypts a Stripe restricted key round-trip", async () => {
    const kp = await generateKeyPair();
    const plain = "rk_test_thisIsNotARealKeyButLooksLikeOne";
    const cipher = await encryptString(plain, kp.publicKeyBase64);
    expect(cipher).not.toBe(plain);
    const back = await decryptString(
      cipher,
      kp.publicKeyBase64,
      kp.secretKeyBase64,
    );
    expect(back).toBe(plain);
  });

  it("produces different ciphertexts for the same plaintext (anonymous nonces)", async () => {
    const kp = await generateKeyPair();
    const plain = "rk_test_xyz";
    const c1 = await encryptString(plain, kp.publicKeyBase64);
    const c2 = await encryptString(plain, kp.publicKeyBase64);
    expect(c1).not.toBe(c2); // sealed_box uses ephemeral keys per call
  });

  it("fails to decrypt with the wrong secret key", async () => {
    const kpA = await generateKeyPair();
    const kpB = await generateKeyPair();
    const cipher = await encryptString("rk_test_secret", kpA.publicKeyBase64);
    await expect(
      decryptString(cipher, kpA.publicKeyBase64, kpB.secretKeyBase64),
    ).rejects.toThrow();
  });

  it("rejects a wrong-length public key with a clear error", async () => {
    // 16 bytes instead of 32
    const tooShort = Buffer.alloc(16, 0x01).toString("base64");
    await expect(encryptString("anything", tooShort)).rejects.toThrow(
      /wrong length/,
    );
  });

  it("encrypts and decrypts arbitrary bytes (CSV blob)", async () => {
    const kp = await generateKeyPair();
    const buf = new TextEncoder().encode(
      "external_customer_id,email,plan_code,status\ncust_1,a@b.c,pro,active\n",
    );
    const cipher = await encryptBytes(buf, kp.publicKeyBase64);
    expect(cipher).toBeInstanceOf(Uint8Array);
    const back = await decryptBytes(
      cipher,
      kp.publicKeyBase64,
      kp.secretKeyBase64,
    );
    expect(new TextDecoder().decode(back)).toContain("external_customer_id");
  });
});
