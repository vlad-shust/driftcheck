// src/lib/jobs/inngest-client.ts
//
// Lightweight Inngest client export. Split from `inngest.ts` so the intake
// route (`POST /api/audit`) — which only needs `inngest.send()` — doesn't
// transitively pull in the worker handler's heavy deps (Playwright +
// react-dom/server). The Inngest serve endpoint at `/api/inngest` keeps
// importing the full `inngest.ts` because it actually runs the handler.

import { Inngest } from "inngest";
import type { AuditId, AuditRunId, WorkspaceId } from "@/lib/types/brand";

export interface AuditRunRequestedEvent {
  name: "audit.run.requested";
  data: {
    workspaceId: WorkspaceId;
    auditId: AuditId;
    auditRunId: AuditRunId;
  };
}

export const inngest = new Inngest({ id: "stripetruth" });
