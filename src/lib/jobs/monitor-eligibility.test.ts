// src/lib/jobs/monitor-eligibility.test.ts

import { describe, expect, it, vi } from "vitest";
import { listEligibleWorkspaceIds } from "./monitor-eligibility";
import { WorkspaceId } from "@/lib/types/brand";

const WS_A = WorkspaceId("11111111-0000-0000-0000-000000000001");
const WS_B = WorkspaceId("22222222-0000-0000-0000-000000000002");

describe("listEligibleWorkspaceIds", () => {
  it("returns the workspace ids the dep impl exposes", async () => {
    const stub = vi.fn(async () => [WS_A, WS_B]);
    const out = await listEligibleWorkspaceIds({
      listEligibleWorkspaceIds: stub,
    });
    expect(out).toEqual([WS_A, WS_B]);
    expect(stub).toHaveBeenCalledTimes(1);
  });

  it("propagates an empty list (no paying workspaces)", async () => {
    const out = await listEligibleWorkspaceIds({
      listEligibleWorkspaceIds: vi.fn(async () => []),
    });
    expect(out).toEqual([]);
  });
});
