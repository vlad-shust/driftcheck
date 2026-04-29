// src/lib/csv/from-storage.ts
//
// Download → sealed-box decrypt → parse. Pure orchestration over injected
// deps so the inngest handler is the only place env-keys are read.

import type { ParseResult } from "./parser";

export interface LoadCsvDeps {
  download: (blobRef: string) => Promise<Uint8Array>;
  decryptBytes: (cipher: Uint8Array) => Promise<Uint8Array>;
  parse: (plaintext: Uint8Array) => ParseResult;
}

export async function loadCsvFromStorage(
  blobRef: string,
  deps: LoadCsvDeps,
): Promise<ParseResult> {
  const cipher = await deps.download(blobRef);
  const plaintext = await deps.decryptBytes(cipher);
  return deps.parse(plaintext);
}
