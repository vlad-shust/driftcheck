// src/lib/billing/workspace-binding.test.ts

import { describe, expect, it, vi } from "vitest";
import {
  bindWorkspaceForCheckout,
  type BindWorkspaceDeps,
} from "./workspace-binding";
import { UserId, WorkspaceId, type AuditRunId } from "@/lib/types/brand";

const UID_A = UserId("aaaaaaaa-0000-0000-0000-000000000001");
const UID_B = UserId("bbbbbbbb-0000-0000-0000-000000000002");
const WS_AUDIT = WorkspaceId("11111111-0000-0000-0000-000000000001");
const WS_LATEST = WorkspaceId("22222222-0000-0000-0000-000000000002");
const WS_STUB = WorkspaceId("33333333-0000-0000-0000-000000000003");
const AR_OK = "55555555-1234-1234-1234-555555555555" as AuditRunId;

function mockDeps(overrides: Partial<BindWorkspaceDeps> = {}): {
  deps: BindWorkspaceDeps;
  spies: BindWorkspaceDeps;
} {
  const deps: BindWorkspaceDeps = {
    upsertUser: overrides.upsertUser ?? vi.fn(async (_email: string) => UID_A),
    findAuditRunOwnership:
      overrides.findAuditRunOwnership ??
      vi.fn(async (_arid: AuditRunId) => null),
    getLatestWorkspaceForUser:
      overrides.getLatestWorkspaceForUser ??
      vi.fn(async (_uid: UserId) => null),
    createStubWorkspace:
      overrides.createStubWorkspace ?? vi.fn(async (_uid: UserId) => WS_STUB),
  };
  // `spies` aliases the same fns we just wired into `deps` so the test can
  // assert on whichever ones the test cared about (default or overridden).
  return { deps, spies: deps };
}

describe("bindWorkspaceForCheckout", () => {
  it("binds via audit_run when prefix matches and owner matches", async () => {
    const { deps, spies } = mockDeps({
      findAuditRunOwnership: vi.fn(async () => ({
        workspaceId: WS_AUDIT,
        ownerUserId: UID_A,
      })),
    });
    const out = await bindWorkspaceForCheckout(
      { email: "founder@example.com", clientReferenceId: `audit_run:${AR_OK}` },
      deps,
    );
    expect(out).toEqual({
      userId: UID_A,
      workspaceId: WS_AUDIT,
      via: "audit_run",
    });
    expect(spies.findAuditRunOwnership).toHaveBeenCalledWith(AR_OK);
    expect(spies.getLatestWorkspaceForUser).not.toHaveBeenCalled();
  });

  it("accepts bare-uuid client_reference_id (forward-compat)", async () => {
    const { deps } = mockDeps({
      findAuditRunOwnership: vi.fn(async () => ({
        workspaceId: WS_AUDIT,
        ownerUserId: UID_A,
      })),
    });
    const out = await bindWorkspaceForCheckout(
      { email: "founder@example.com", clientReferenceId: AR_OK },
      deps,
    );
    expect(out.via).toBe("audit_run");
    expect(out.workspaceId).toBe(WS_AUDIT);
  });

  it("falls through to latest when audit_run owner doesn't match", async () => {
    // User upserted as UID_A but audit_run is owned by UID_B → mismatch.
    const { deps, spies } = mockDeps({
      findAuditRunOwnership: vi.fn(async () => ({
        workspaceId: WS_AUDIT,
        ownerUserId: UID_B,
      })),
      getLatestWorkspaceForUser: vi.fn(async () => WS_LATEST),
    });
    const out = await bindWorkspaceForCheckout(
      {
        email: "founder@example.com",
        clientReferenceId: `audit_run:${AR_OK}`,
      },
      deps,
    );
    expect(out).toEqual({
      userId: UID_A,
      workspaceId: WS_LATEST,
      via: "latest",
    });
    expect(spies.getLatestWorkspaceForUser).toHaveBeenCalledWith(UID_A);
  });

  it("falls through to latest when audit_run isn't found", async () => {
    const { deps } = mockDeps({
      findAuditRunOwnership: vi.fn(async () => null),
      getLatestWorkspaceForUser: vi.fn(async () => WS_LATEST),
    });
    const out = await bindWorkspaceForCheckout(
      { email: "x@y.z", clientReferenceId: `audit_run:${AR_OK}` },
      deps,
    );
    expect(out.via).toBe("latest");
    expect(out.workspaceId).toBe(WS_LATEST);
  });

  it("ignores malformed audit_run hints", async () => {
    const { deps, spies } = mockDeps({
      getLatestWorkspaceForUser: vi.fn(async () => WS_LATEST),
    });
    const out = await bindWorkspaceForCheckout(
      { email: "x@y.z", clientReferenceId: "audit_run:not-a-uuid" },
      deps,
    );
    expect(out.via).toBe("latest");
    expect(spies.findAuditRunOwnership).not.toHaveBeenCalled();
  });

  it("ignores empty/missing client_reference_id", async () => {
    const { deps, spies } = mockDeps({
      getLatestWorkspaceForUser: vi.fn(async () => WS_LATEST),
    });
    await bindWorkspaceForCheckout({ email: "x@y.z" }, deps);
    await bindWorkspaceForCheckout(
      { email: "x@y.z", clientReferenceId: "" },
      deps,
    );
    await bindWorkspaceForCheckout(
      { email: "x@y.z", clientReferenceId: null },
      deps,
    );
    expect(spies.findAuditRunOwnership).not.toHaveBeenCalled();
  });

  it("creates a stub workspace for a brand-new user", async () => {
    const { deps, spies } = mockDeps({
      // upsertUser returns a fresh user, no workspaces exist
      getLatestWorkspaceForUser: vi.fn(async () => null),
    });
    const out = await bindWorkspaceForCheckout(
      { email: "neverran@audit.io" },
      deps,
    );
    expect(out).toEqual({
      userId: UID_A,
      workspaceId: WS_STUB,
      via: "stub",
    });
    expect(spies.createStubWorkspace).toHaveBeenCalledWith(UID_A);
  });

  it("lowercases email before upsert", async () => {
    const { deps, spies } = mockDeps({
      getLatestWorkspaceForUser: vi.fn(async () => WS_LATEST),
    });
    await bindWorkspaceForCheckout(
      { email: "MiXeD@CASE.com" },
      deps,
    );
    expect(spies.upsertUser).toHaveBeenCalledWith("mixed@case.com");
  });
});
