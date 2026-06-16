// src/app/account/sandbox/page.tsx
//
// Localhost-only preview of /account. By default it pulls a real
// workspace's findings + audit info from the dev DB so the dashboard
// looks like a paying user with actual leaks — and synthesizes the
// subscription + last monitor job (which only exist for real paying
// users) per the ?state= variant.
//
// Gated on DRIFTCHECK_DEV_BYPASS_ACCOUNT_GATE=1 — set in .env.local. The
// var is unset on Vercel (.env.local is gitignored), so this route 404s
// in production. Server actions inside <AccountView isSandbox /> are
// replaced with disabled buttons regardless.
//
// State variants via ?state=:
//   trialing (default) · active · past_due · canceling · clean
//
// ?source=mock forces fully-hardcoded data (no DB hit) — useful when
// the dev DB is empty.

import { notFound } from "next/navigation";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { BRAND_NAME } from "@/lib/brand";
import { getDb } from "@/lib/db/client";
import {
  driftFindings,
  users,
  workspaces,
  type DriftFinding,
  type MonitorJob,
  type Subscription,
  type Workspace,
} from "@/lib/db/schema";
import { UserId, WorkspaceId } from "@/lib/types/brand";
import {
  defaultAccountDataDeps,
  loadAccountSnapshot,
  nextNightlyTickFrom,
  type AccountDataDeps,
  type AccountSnapshot,
} from "../account-data";
import { AccountView } from "../account-view";

export const dynamic = "force-dynamic";

export const metadata = {
  title: `Account sandbox — ${BRAND_NAME}`,
  description: "Localhost-only mock-data preview of the /account dashboard.",
  robots: { index: false, follow: false },
};

type State =
  | "trialing"
  | "active"
  | "past_due"
  | "canceling"
  | "clean";

const STATES: ReadonlySet<State> = new Set([
  "trialing",
  "active",
  "past_due",
  "canceling",
  "clean",
]);

type SearchParams = Promise<{ state?: string; source?: string }>;

export default async function AccountSandboxPage({
  searchParams,
}: {
  searchParams: SearchParams;
}): Promise<React.ReactNode> {
  if (process.env["DRIFTCHECK_DEV_BYPASS_ACCOUNT_GATE"] !== "1") {
    notFound();
  }

  const sp = await searchParams;
  const requested = (sp.state ?? "trialing").toString();
  const state: State = STATES.has(requested as State)
    ? (requested as State)
    : "trialing";
  const forceMock = (sp.source ?? "").toString() === "mock";

  let snapshot: AccountSnapshot;
  let email: string;

  if (forceMock) {
    snapshot = buildMockSnapshot(state);
    email = "founder@acme.test";
  } else {
    const real = await loadRealishSnapshot(state);
    if (real) {
      snapshot = real.snapshot;
      email = real.email;
    } else {
      // Empty dev DB — fall back to mock so the page still renders.
      snapshot = buildMockSnapshot(state);
      email = "founder@acme.test";
    }
  }

  return (
    <AccountView
      user={{ email }}
      snapshot={snapshot}
      welcome={state === "trialing"}
      reuploaded={false}
      errorMsg={undefined}
      isStub={false}
      isSandbox
    />
  );
}

// ── real data ────────────────────────────────────────────────────────────

/**
 * Pull a real workspace's findings + audit info from the dev DB and
 * splice in a synthesized subscription + monitor job (which only exist
 * for actual paying users). Picks the workspace with the most live
 * findings to give the dashboard something to render.
 */
async function loadRealishSnapshot(
  state: State,
): Promise<{ snapshot: AccountSnapshot; email: string } | null> {
  const db = getDb();

  const picked = await db
    .select({
      id: workspaces.id,
      ownerUserId: workspaces.ownerUserId,
      email: users.email,
      findingCount: sql<number>`count(${driftFindings.id})::int`.as(
        "finding_count",
      ),
    })
    .from(workspaces)
    .innerJoin(users, eq(users.id, workspaces.ownerUserId))
    .innerJoin(driftFindings, eq(driftFindings.workspaceId, workspaces.id))
    .where(
      and(
        isNull(workspaces.deletedAt),
        isNull(driftFindings.acknowledgedAt),
        isNull(driftFindings.dismissedAt),
      ),
    )
    .groupBy(workspaces.id, users.email)
    .orderBy(desc(sql`count(${driftFindings.id})`))
    .limit(1);

  const row = picked[0];
  if (!row) return null;

  // Override only getWorkspace so loadAccountSnapshot reads the picked
  // row instead of the user's most-recent workspace (some test users own
  // multiple — the most recent is usually the empty one).
  const wsId = WorkspaceId(row.id);
  const userId = UserId(row.ownerUserId);
  const realDeps = defaultAccountDataDeps();
  const overriddenDeps: AccountDataDeps = {
    ...realDeps,
    getWorkspace: async () => {
      const rows = await db
        .select()
        .from(workspaces)
        .where(eq(workspaces.id, wsId))
        .limit(1);
      return rows[0] ?? null;
    },
  };

  const real = await loadAccountSnapshot(userId, overriddenDeps);

  // Real data doesn't have a subscription or monitor job for free-audit
  // workspaces, so synthesize both per the requested state.
  return {
    snapshot: {
      ...real,
      subscription: buildSubscription(state, wsId),
      lastMonitorJob: buildLastMonitorJob(wsId, real.topFindings.length),
    },
    email: row.email ?? "",
  };
}

// ── synthesized fragments (subscription + last job) ─────────────────────

const TRIAL_END = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
const PERIOD_END = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
const LAST_SCAN_AT = (() => {
  // Yesterday at 06:00 UTC — matches the cron rhythm.
  const d = new Date();
  d.setUTCHours(6, 0, 0, 0);
  if (d.getTime() > Date.now()) d.setUTCDate(d.getUTCDate() - 1);
  return d;
})();

function buildSubscription(
  state: State,
  workspaceId: Workspace["id"],
): Subscription | null {
  if (state === "clean") return null;

  const base: Subscription = {
    id: "33333333-3333-4333-8333-333333333333",
    workspaceId,
    stripeCustomerId: "cus_mock" as Subscription["stripeCustomerId"],
    stripeSubscriptionId:
      "sub_mock" as Subscription["stripeSubscriptionId"],
    status: "trialing",
    currentPeriodEnd: PERIOD_END,
    trialEnd: TRIAL_END,
    cancelAtPeriodEnd: false,
    priceId: "price_mock" as Subscription["priceId"],
    createdAt: new Date(Date.now() - 14 * 24 * 60 * 60 * 1000),
  };

  switch (state) {
    case "trialing":
      return base;
    case "active":
      return { ...base, status: "active", trialEnd: null };
    case "past_due":
      return { ...base, status: "past_due", trialEnd: null };
    case "canceling":
      return {
        ...base,
        status: "active",
        trialEnd: null,
        cancelAtPeriodEnd: true,
      };
  }
}

function buildLastMonitorJob(
  workspaceId: Workspace["id"],
  findingsCount: number,
): MonitorJob {
  return {
    id: "44444444-4444-4444-8444-444444444444",
    workspaceId,
    kind: "nightly_full_scan",
    inngestRunId: "01HMOCK_INNGEST_RUN",
    newFindingsCount: findingsCount,
    status: "completed",
    digestSentAt: LAST_SCAN_AT,
    createdAt: LAST_SCAN_AT,
  };
}

// ── fully-mocked fallback (used when DB is empty or ?source=mock) ───────

const MOCK_WORKSPACE: Workspace = {
  id: "11111111-1111-4111-8111-111111111111" as Workspace["id"],
  ownerUserId: "22222222-2222-4222-8222-222222222222" as Workspace["ownerUserId"],
  displayName: "Acme Inc Workspace",
  stripeKeyEncrypted: "mock-encrypted-key",
  stripeAccountId: "acct_mock" as Workspace["stripeAccountId"],
  slackWebhookUrlEncrypted: null,
  plan: "monitor",
  ourStripeSubscriptionId: "sub_mock",
  deletedAt: null,
  createdAt: new Date("2026-04-01T12:00:00Z"),
};

const MOCK_FINDINGS: DriftFinding[] = [
  {
    id: "55555555-5555-4555-8555-555555555555" as DriftFinding["id"],
    auditRunId: "66666666-6666-4666-8666-666666666666" as DriftFinding["auditRunId"],
    workspaceId: MOCK_WORKSPACE.id,
    category: "D3",
    severity: "critical",
    stripeObjectType: "subscription",
    stripeObjectId: "sub_1OmockA",
    csvRowExternalId: "usr_88412",
    stripeValue: { status: "active" },
    csvValue: { status: "canceled" },
    dollarImpactCents: 89_00,
    explanation: null,
    dedupeKey: "mock-1",
    dedupedFindingId: null,
    acknowledgedAt: null,
    dismissedAt: null,
    createdAt: LAST_SCAN_AT,
  },
  {
    id: "77777777-7777-4777-8777-777777777777" as DriftFinding["id"],
    auditRunId: "66666666-6666-4666-8666-666666666666" as DriftFinding["auditRunId"],
    workspaceId: MOCK_WORKSPACE.id,
    category: "D5",
    severity: "high",
    stripeObjectType: "customer",
    stripeObjectId: "cus_1OmockB",
    csvRowExternalId: null,
    stripeValue: { email: "ghost@redacted" },
    csvValue: null,
    dollarImpactCents: 49_00,
    explanation: null,
    dedupeKey: "mock-2",
    dedupedFindingId: null,
    acknowledgedAt: null,
    dismissedAt: null,
    createdAt: LAST_SCAN_AT,
  },
  {
    id: "88888888-8888-4888-8888-888888888888" as DriftFinding["id"],
    auditRunId: "66666666-6666-4666-8666-666666666666" as DriftFinding["auditRunId"],
    workspaceId: MOCK_WORKSPACE.id,
    category: "D6",
    severity: "high",
    stripeObjectType: "invoice",
    stripeObjectId: "in_1OmockC",
    csvRowExternalId: "usr_42091",
    stripeValue: { status: "past_due" },
    csvValue: { status: "active" },
    dollarImpactCents: 29_00,
    explanation: null,
    dedupeKey: "mock-3",
    dedupedFindingId: null,
    acknowledgedAt: null,
    dismissedAt: null,
    createdAt: LAST_SCAN_AT,
  },
];

function buildMockSnapshot(state: State): AccountSnapshot {
  return {
    workspace: MOCK_WORKSPACE,
    subscription: buildSubscription(state, MOCK_WORKSPACE.id),
    hasAudit: true,
    csvOnFileAt: LAST_SCAN_AT,
    lastMonitorJob: buildLastMonitorJob(MOCK_WORKSPACE.id, MOCK_FINDINGS.length),
    nextScanAt: nextNightlyTickFrom(new Date()),
    latestAuditRunId:
      "66666666-6666-4666-8666-666666666666" as AccountSnapshot["latestAuditRunId"],
    topFindings: MOCK_FINDINGS,
    auditHistory: [
      {
        id: "66666666-6666-4666-8666-666666666666" as AccountSnapshot["latestAuditRunId"] & string,
        findingsCount: MOCK_FINDINGS.length,
        totalLeakageCents: 8700,
        createdAt: LAST_SCAN_AT,
      },
      {
        id: "55555555-5555-4555-8555-555555555555" as AccountSnapshot["latestAuditRunId"] & string,
        findingsCount: 1,
        totalLeakageCents: 2900,
        createdAt: new Date(LAST_SCAN_AT.getTime() - 7 * 24 * 3600 * 1000),
      },
    ],
  };
}
