// src/lib/jobs/monitor-digest.test.ts

import { describe, expect, it, vi } from "vitest";
import {
  pickDigestVariant,
  sendMonitorDigest,
  type DigestContext,
  type DigestFinding,
  type SendMonitorDigestDeps,
} from "./monitor-digest";
import { AuditRunId, WorkspaceId } from "@/lib/types/brand";

const WS = WorkspaceId("11111111-0000-0000-0000-000000000001");
const RUN = AuditRunId("bbbbbbbb-0000-0000-0000-000000000001");
const JOB = "cccccccc-0000-0000-0000-000000000001";

function ctx(over: Partial<DigestContext> = {}): DigestContext {
  return {
    workspaceId: WS,
    monitorJobId: JOB,
    recipientEmail: "founder@example.com",
    scanAt: new Date("2026-05-14T06:00:00Z"),
    stripeAccountIdLast4: "abcd",
    currentRunFindings: [],
    previousDedupeKeys: new Set(),
    isFirstDigest: false,
    digestAlreadySent: false,
    ...over,
  };
}

function f(
  severity: DigestFinding["severity"],
  dedupeKey: string,
  category: DigestFinding["category"] = "D3",
): DigestFinding {
  return { severity, category, dedupeKey };
}

describe("pickDigestVariant", () => {
  it("returns 'critical' when any new finding is critical", () => {
    expect(
      pickDigestVariant([f("high", "a"), f("critical", "b")], false),
    ).toBe("critical");
  });

  it("returns 'standard' when new findings exist but none critical", () => {
    expect(pickDigestVariant([f("high", "a"), f("medium", "b")], false)).toBe(
      "standard",
    );
  });

  it("returns 'clean_first' on first scan with no new findings", () => {
    expect(pickDigestVariant([], true)).toBe("clean_first");
  });

  it("returns null on subsequent scan with no new findings (no email)", () => {
    expect(pickDigestVariant([], false)).toBeNull();
  });
});

describe("sendMonitorDigest", () => {
  function buildDeps(c: DigestContext | null): {
    deps: SendMonitorDigestDeps;
    markDigestSent: ReturnType<typeof vi.fn>;
    send: ReturnType<typeof vi.fn>;
  } {
    // Create send mock fresh per test. Wrapping a shared vi.fn() (e.g.
    // `vi.fn(sendOk)` with sendOk hoisted) shares mock.calls state under
    // vitest 4 — assertions on `send.mock.calls[0]` then read the FIRST
    // test's args, not the current test's.
    const markDigestSent = vi.fn(async () => undefined);
    const send = vi.fn(async () => ({ ok: true as const, id: "msg_1" }));
    const deps: SendMonitorDigestDeps = {
      loadDigestContext: vi.fn(async () => c),
      markDigestSent,
      send,
    };
    return { deps, markDigestSent, send };
  }

  it("skips when no context (no monitor_job found)", async () => {
    const { deps, send, markDigestSent } = buildDeps(null);
    const out = await sendMonitorDigest(RUN, JOB, deps);
    expect(out).toEqual({ ok: true, sent: false, skipped: "no-job" });
    expect(send).not.toHaveBeenCalled();
    expect(markDigestSent).not.toHaveBeenCalled();
  });

  it("skips when digest already sent (cross-replay idempotency)", async () => {
    const { deps, send, markDigestSent } = buildDeps(
      ctx({ digestAlreadySent: true }),
    );
    const out = await sendMonitorDigest(RUN, JOB, deps);
    expect(out).toEqual({ ok: true, sent: false, skipped: "already-sent" });
    expect(send).not.toHaveBeenCalled();
    expect(markDigestSent).not.toHaveBeenCalled();
  });

  it("skips silent when no-new-and-not-first", async () => {
    const { deps, send, markDigestSent } = buildDeps(
      ctx({
        currentRunFindings: [f("high", "a")],
        previousDedupeKeys: new Set(["a"]),
        isFirstDigest: false,
      }),
    );
    const out = await sendMonitorDigest(RUN, JOB, deps);
    expect(out).toEqual({
      ok: true,
      sent: false,
      skipped: "no-new-and-not-first",
    });
    expect(send).not.toHaveBeenCalled();
  });

  it("sends clean_first on first scan with nothing new", async () => {
    const { deps, send, markDigestSent } = buildDeps(
      ctx({
        currentRunFindings: [f("high", "a"), f("medium", "b")],
        previousDedupeKeys: new Set(["a", "b"]),
        isFirstDigest: true,
      }),
    );
    const out = await sendMonitorDigest(RUN, JOB, deps);
    expect(out).toEqual({
      ok: true,
      sent: true,
      variant: "clean_first",
      newCount: 0,
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(markDigestSent).toHaveBeenCalledWith(JOB);
  });

  it("sends critical variant when any new finding is critical", async () => {
    const { deps, send } = buildDeps(
      ctx({
        currentRunFindings: [
          f("high", "a"),
          f("critical", "b"),
          f("medium", "c"),
        ],
        previousDedupeKeys: new Set(["a"]),
      }),
    );
    const out = await sendMonitorDigest(RUN, JOB, deps);
    if (!out.ok || !out.sent) throw new Error("expected sent: true");
    expect(out.variant).toBe("critical");
    expect(out.newCount).toBe(2);
    const sendArg = send.mock.calls[0]?.[0];
    expect(sendArg.subject).toMatch(/critical/i);
  });

  it("sends standard variant for new non-critical findings", async () => {
    const { deps, send } = buildDeps(
      ctx({
        currentRunFindings: [f("medium", "a"), f("low", "b")],
        previousDedupeKeys: new Set(),
      }),
    );
    const out = await sendMonitorDigest(RUN, JOB, deps);
    if (!out.ok || !out.sent) throw new Error("expected sent: true");
    expect(out.variant).toBe("standard");
    expect(out.newCount).toBe(2);
    const sendArg = send.mock.calls[0]?.[0];
    expect(sendArg.subject).not.toMatch(/critical/i);
    expect(sendArg.subject).toMatch(/2 new/i);
  });

  it("does NOT stamp digestSentAt on permanent send failure", async () => {
    const send = vi.fn(async () => ({
      ok: false as const,
      status: 422,
      transient: false,
      message: "invalid recipient",
    }));
    const markDigestSent = vi.fn(async () => undefined);
    const deps: SendMonitorDigestDeps = {
      loadDigestContext: vi.fn(async () =>
        ctx({
          currentRunFindings: [f("high", "a")],
          previousDedupeKeys: new Set(),
        }),
      ),
      markDigestSent,
      send,
    };
    const out = await sendMonitorDigest(RUN, JOB, deps);
    expect(out.ok).toBe(false);
    expect(markDigestSent).not.toHaveBeenCalled();
  });

  it("throws on transient failure so Inngest retries the step", async () => {
    const send = vi.fn(async () => ({
      ok: false as const,
      status: 502,
      transient: true,
      message: "upstream",
    }));
    const deps: SendMonitorDigestDeps = {
      loadDigestContext: vi.fn(async () =>
        ctx({
          currentRunFindings: [f("high", "a")],
          previousDedupeKeys: new Set(),
        }),
      ),
      markDigestSent: vi.fn(async () => undefined),
      send,
    };
    await expect(sendMonitorDigest(RUN, JOB, deps)).rejects.toThrow(/transient/);
  });
});
