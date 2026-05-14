import { seal } from "tweetnacl-sealedbox-js";

const SEALED_BOX_PUBLICKEY_BYTES = 32;

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function encryptBytesBrowser(
  plaintext: Uint8Array,
  recipientPublicKeyBase64: string,
): Promise<Uint8Array> {
  const pub = base64ToBytes(recipientPublicKeyBase64);
  if (pub.length !== SEALED_BOX_PUBLICKEY_BYTES) {
    throw new Error(
      `recipient public key has wrong length: expected ${SEALED_BOX_PUBLICKEY_BYTES}, got ${pub.length}`,
    );
  }
  return seal(plaintext, pub);
}
