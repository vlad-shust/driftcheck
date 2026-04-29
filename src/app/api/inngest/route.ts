// src/app/api/inngest/route.ts
import { serve } from "inngest/next";
import { allFunctions, inngest } from "@/lib/jobs/inngest";

export const { GET, POST, PUT } = serve({
  client: inngest,
  functions: allFunctions,
});
