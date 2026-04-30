// src/lib/util/chunk.ts

/**
 * Split an array into fixed-size batches. Used by persistFindings (C10)
 * to stay under Postgres's 65,535 bind-parameter limit on bulk INSERTs.
 */
export function chunk<T>(arr: readonly T[], size: number): T[][] {
  if (size <= 0) throw new Error(`chunk size must be positive (got ${size})`);
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out;
}
