// drizzle.config.ts
import { config } from "dotenv";
import { defineConfig } from "drizzle-kit";

config({ path: ".env.local" });

// drizzle-kit's push/migrate uses prepared statements, which Supavisor's
// transaction-mode pooler (port 6543) doesn't support — the introspection
// query hangs forever. Migrations must go through the session pooler
// (port 5432) or direct connection. Runtime app code keeps using
// DATABASE_URL on the transaction pooler with prepare:false.
const url =
  process.env["DRIZZLE_DATABASE_URL"] ??
  process.env["DATABASE_URL"] ??
  "postgres://stub:stub@localhost:5432/stub";

export default defineConfig({
  schema: "./src/lib/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: { url },
  strict: true,
  verbose: true,
});
