// src/test/setup.ts
//
// Vitest global setup. Keep this small — most tests should be pure.
// Per-test determinism (Date.now, etc.) lives inside the tests themselves.

// NODE_ENV is read-only in strict TS — assign via Object.assign.
Object.assign(process.env, { NODE_ENV: "test" });
