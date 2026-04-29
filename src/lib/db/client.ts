// src/lib/db/client.ts
//
// Drizzle client over `postgres`. Per Plan-agent guidance:
//   - Next.js routes use the Supabase **transaction-mode pooler** (port 6543).
//   - The Inngest worker (D5+) gets a separate session-mode client (5432).
//
// We lazy-init so `import` is safe in modules that may run without DB env
// (tests, build-time route discovery, etc.).

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

let cachedDb: ReturnType<typeof drizzle<typeof schema>> | null = null;

export function getDb(): ReturnType<typeof drizzle<typeof schema>> {
  if (cachedDb !== null) return cachedDb;
  const url = process.env["DATABASE_URL"];
  if (!url) {
    throw new Error(
      "DATABASE_URL is not set. Paste the Supabase transaction-mode pooler URL (port 6543) into .env.local.",
    );
  }
  // prepare:false is required for the transaction-mode pooler (PgBouncer).
  const client = postgres(url, { prepare: false, max: 5 });
  cachedDb = drizzle(client, { schema });
  return cachedDb;
}

export type Db = ReturnType<typeof getDb>;
