// src/lib/crypto/sealed-box.ts
//
// libsodium sealed_box wrapper for at-rest encryption of sensitive columns
// (Stripe restricted keys, Slack webhook URLs) per §7.9 of the spec.
//
// Sealed boxes are anonymous: encryption only needs the recipient's public
// key, decryption needs both keys. We use this asymmetric pattern so the
// public key can live anywhere (env var, CI build) while the private key is
// scoped to the worker that actually decrypts before calling Stripe.
//
// libsodium-wrappers needs `await sodium.ready` once per process. We
// memoize a singleton — the first call waits, subsequent calls are
// synchronous-cheap.
//
// `serverExternalPackages: ["libsodium-wrappers"]` in next.config.ts keeps
// the WASM out of the Next bundle.

import _sodium from "libsodium-wrappers";

let readyPromise: Promise<typeof _sodium> | null = null;

async function ready(): Promise<typeof _sodium> {
  if (readyPromise === null) {
    readyPromise = (async () => {
      await _sodium.ready;
      return _sodium;
    })();
  }
  return readyPromise;
}

export interface KeyPair {
  publicKeyBase64: string;
  secretKeyBase64: string;
}

/**
 * Generate a Curve25519 keypair encoded as base64 strings.
 * Used by `scripts/gen-keypair.ts` once per environment to seed
 * `LIBSODIUM_RECIPIENT_PUBLIC_KEY` and `LIBSODIUM_RECIPIENT_SECRET_KEY`.
 */
export async function generateKeyPair(): Promise<KeyPair> {
  const sodium = await ready();
  const kp = sodium.crypto_box_keypair();
  return {
    publicKeyBase64: sodium.to_base64(kp.publicKey, sodium.base64_variants.ORIGINAL),
    secretKeyBase64: sodium.to_base64(kp.privateKey, sodium.base64_variants.ORIGINAL),
  };
}

/**
 * Encrypt a UTF-8 string with a sealed box. Output is base64.
 * @throws if the public key is not a valid base64-encoded 32-byte key.
 */
export async function encryptString(
  plaintext: string,
  recipientPublicKeyBase64: string,
): Promise<string> {
  const sodium = await ready();
  const pub = sodium.from_base64(recipientPublicKeyBase64, sodium.base64_variants.ORIGINAL);
  if (pub.length !== sodium.crypto_box_PUBLICKEYBYTES) {
    throw new Error(
      `recipient public key has wrong length: expected ${sodium.crypto_box_PUBLICKEYBYTES}, got ${pub.length}`,
    );
  }
  const cipher = sodium.crypto_box_seal(plaintext, pub);
  return sodium.to_base64(cipher, sodium.base64_variants.ORIGINAL);
}

/**
 * Encrypt arbitrary bytes (e.g. a CSV file). Output is raw bytes — for DB
 * persistence convert with `Buffer.from(out)`; for storage paths the caller
 * decides the on-disk encoding.
 */
export async function encryptBytes(
  plaintext: Uint8Array,
  recipientPublicKeyBase64: string,
): Promise<Uint8Array> {
  const sodium = await ready();
  const pub = sodium.from_base64(recipientPublicKeyBase64, sodium.base64_variants.ORIGINAL);
  if (pub.length !== sodium.crypto_box_PUBLICKEYBYTES) {
    throw new Error(
      `recipient public key has wrong length: expected ${sodium.crypto_box_PUBLICKEYBYTES}, got ${pub.length}`,
    );
  }
  return sodium.crypto_box_seal(plaintext, pub);
}

/**
 * Decrypt a base64-encoded sealed box back to its original UTF-8 string.
 * Throws on tampered ciphertext or wrong keypair.
 */
export async function decryptString(
  ciphertextBase64: string,
  recipientPublicKeyBase64: string,
  recipientSecretKeyBase64: string,
): Promise<string> {
  const sodium = await ready();
  const cipher = sodium.from_base64(ciphertextBase64, sodium.base64_variants.ORIGINAL);
  const pub = sodium.from_base64(recipientPublicKeyBase64, sodium.base64_variants.ORIGINAL);
  const sec = sodium.from_base64(recipientSecretKeyBase64, sodium.base64_variants.ORIGINAL);
  const plain = sodium.crypto_box_seal_open(cipher, pub, sec);
  return new TextDecoder().decode(plain);
}

/**
 * Decrypt raw sealed-box bytes back to bytes.
 */
export async function decryptBytes(
  ciphertext: Uint8Array,
  recipientPublicKeyBase64: string,
  recipientSecretKeyBase64: string,
): Promise<Uint8Array> {
  const sodium = await ready();
  const pub = sodium.from_base64(recipientPublicKeyBase64, sodium.base64_variants.ORIGINAL);
  const sec = sodium.from_base64(recipientSecretKeyBase64, sodium.base64_variants.ORIGINAL);
  return sodium.crypto_box_seal_open(ciphertext, pub, sec);
}
