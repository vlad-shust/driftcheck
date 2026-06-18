// src/lib/recon/run-scan.test.ts
import { beforeEach, describe, expect, it, vi } from "vitest";
import { runScan, type RunScanDeps } from "./run-scan";
import { AuditId, AuditRunId, WorkspaceId } from "@/lib/types/brand";
import type {
  Finding,
  StripeEvent,
  StripeInvoice,
  StripeSubscription,
  StripeWebhookEndpoint,
} from "./types";
import { buildIndexedCsv } from "./csv-index";
import type { ParsedRow } from "@/lib/csv/parser";
import type { ColumnMapping } from "@/lib/csv/canonical-fields";

const RUN = AuditRunId("run_t");
const WS = WorkspaceId("ws_t");
const AUDIT = AuditId("audit_t");

function endpoint(id: string): StripeWebhookEndpoint {
  return {
    id,
    url: `https://api.example.com/${id}`,
    enabled_events: ["*"],
    status: "enabled",
    created: 1735689600,
  };
}

function event(opts: {
  id: string;
  type: string;
  ageHours: number;
  pending: number;
  scanAt: Date;
}): StripeEvent {
  return {
    id: opts.id,
    type: opts.type,
    created: Math.floor((opts.scanAt.getTime() - opts.ageHours * 3600 * 1000) / 1000),
    pending_webhooks: opts.pending,
    request: null,
    data: { object: { id: `obj_${opts.id}` } },
  };
}

function invoice(opts: {
  id: string;
  customer: string;
  email: string | null;
  amount: number;
}): StripeInvoice {
  return {
    id: opts.id,
    status: "paid",
    amount_paid: opts.amount,
    created: Math.floor(Date.now() / 1000) - 30 * 24 * 60 * 60,
    customer: { id: opts.customer, email: opts.email },
  };
}

function row(overrides: Partial<ParsedRow> = {}): ParsedRow {
  return {
    externalCustomerId: "cust_app_1",
    email: "in-csv@example.com",
    planCode: "pro",
    status: "active",
    ...overrides,
  };
}

async function* iterate<T>(items: readonly T[]): AsyncGenerator<T> {
  for (const item of items) yield item;
}

type StripeMock = ReturnType<RunScanDeps["buildStripeClient"]>;

function buildMockStripeClient(overrides: Partial<StripeMock> = {}): StripeMock {
  return {
    listWebhookEndpoints: () => iterate<StripeWebhookEndpoint>([]),
    listEventsSince: () => iterate<StripeEvent>([]),
    listPaidInvoicesSince: () => iterate<StripeInvoice>([]),
    listSubscriptionsForCustomer: () => iterate<StripeSubscription>([]),
    listSubscriptionsCreatedSince: () => iterate<StripeSubscription>([]),
    listActiveSubscriptions: () => iterate<StripeSubscription>([]),
    ...overrides,
  };
}

interface DepOverrides extends Partial<RunScanDeps> {
  endpoints?: StripeWebhookEndpoint[];
  events?: StripeEvent[];
  invoices?: StripeInvoice[];
  /** Map of customerId → list of subscription objects to return for that lookup. */
  subsByCustomer?: Map<string, StripeSubscription[]>;
  /** Subscriptions returned by listSubscriptionsCreatedSince() for D3. */
  subscriptionsCreated?: StripeSubscription[];
  /** Subscriptions returned by listActiveSubscriptions() for D8/D9. */
  activeSubscriptions?: StripeSubscription[];
  scanAt?: Date;
  csvBlobRef?: string | null;
  csvRows?: ParsedRow[];
  columnMapping?: ColumnMapping | null;
}

function makeDeps(overrides: DepOverrides = {}): RunScanDeps {
  const scanAt = overrides.scanAt ?? new Date("2026-04-28T12:00:00Z");
  const endpoints = overrides.endpoints ?? [endpoint("we_1")];
  const events = overrides.events ?? [];
  const invoices = overrides.invoices ?? [];
  const subsByCustomer = overrides.subsByCustomer ?? new Map();
  const subscriptionsCreated = overrides.subscriptionsCreated ?? [];
  const activeSubscriptions = overrides.activeSubscriptions ?? [];

  return {
    loadContext:
      overrides.loadContext ??
      vi.fn().mockResolvedValue({
        workspaceId: WS,
        auditId: AUDIT,
        encryptedStripeKey: "ENCRYPTED",
        csvBlobRef: overrides.csvBlobRef ?? null,
        columnMapping: overrides.columnMapping ?? null,
        workspaceDisplayName: "Acme Inc",
        stripeAccountIdLast4: "1234",
      }),
    decryptKey:
      overrides.decryptKey ?? vi.fn().mockResolvedValue("rk_test_decrypted"),
    loadCsv:
      overrides.loadCsv ??
      vi.fn().mockResolvedValue(buildIndexedCsv(overrides.csvRows ?? [])),
    buildStripeClient:
      overrides.buildStripeClient ??
      vi.fn().mockReturnValue(
        buildMockStripeClient({
          listWebhookEndpoints: () => iterate(endpoints),
          listEventsSince: () => iterate(events),
          listPaidInvoicesSince: () => iterate(invoices),
          listSubscriptionsForCustomer: (id: string) =>
            iterate<StripeSubscription>(subsByCustomer.get(id) ?? []),
          listSubscriptionsCreatedSince: () =>
            iterate<StripeSubscription>(subscriptionsCreated),
          listActiveSubscriptions: () =>
            iterate<StripeSubscription>(activeSubscriptions),
        }),
      ),
    markRunning: overrides.markRunning ?? vi.fn().mockResolvedValue(true),
    persistFindings:
      overrides.persistFindings ?? vi.fn().mockResolvedValue(undefined),
    markCompleted:
      overrides.markCompleted ?? vi.fn().mockResolvedValue(undefined),
    markFailed: overrides.markFailed ?? vi.fn().mockResolvedValue(undefined),
    setAuditPlanMap:
      overrides.setAuditPlanMap ?? vi.fn().mockResolvedValue(true),
    now: () => scanAt,
  };
}

describe("runScan", () => {
  beforeEach(() => vi.clearAllMocks());

  it("runs D2 end-to-end and writes a finding for an undrained high-sev event", async () => {
    const scanAt = new Date("2026-04-28T12:00:00Z");
    const events: StripeEvent[] = [
      event({ id: "evt_1", type: "invoice.payment_succeeded", ageHours: 48, pending: 0, scanAt }),
      event({ id: "evt_2", type: "customer.subscription.deleted", ageHours: 48, pending: 1, scanAt }),
    ];
    const persist = vi.fn().mockResolvedValue(undefined);
    const completed = vi.fn().mockResolvedValue(undefined);
    const deps = makeDeps({
      events,
      scanAt,
      persistFindings: persist,
      markCompleted: completed,
    });

    const out = await runScan(RUN, deps);
    expect(out.ok).toBe(true);
    // D2 high (endpoint) + D1 medium (partial-confidence on the stuck event,
    // no-CSV path). Both detectors correctly fire on the same fixture.
    expect(out.findingsCount).toBe(2);
    expect(deps.markRunning).toHaveBeenCalledOnce();
    expect(persist).toHaveBeenCalledOnce();
    expect(completed).toHaveBeenCalledWith(RUN, {
      findingsCount: 2,
      totalLeakageCents: 0,
      partialErrors: null,
    });
    const persistArg = persist.mock.calls[0]?.[0];
    const d2 = persistArg.findings.find((f: Finding) => f.category === "D2");
    expect(d2?.severity).toBe("high");
    const d1 = persistArg.findings.find((f: Finding) => f.category === "D1");
    expect(d1?.severity).toBe("medium");
    expect(d1?.stripeObjectType).toBe("event");
  });

  it("runs D8 + D9 key-only (no CSV) from the active-subscriptions pull", async () => {
    const scanAt = new Date("2026-04-28T12:00:00Z");
    const persist = vi.fn().mockResolvedValue(undefined);
    const expiredCouponSub: StripeSubscription = {
      id: "sub_coupon",
      status: "active",
      customer: { id: "cus_a", email: "a@b.com" },
      created: 1700000000,
      items: { data: [{ price: { id: "price_a", unit_amount: 5000 } }] },
      discounts: [
        {
          id: "di_1",
          coupon: {
            id: "co_bf",
            valid: true,
            percent_off: 20,
            amount_off: null,
            duration: "forever",
            redeem_by: Math.floor(scanAt.getTime() / 1000) - 30 * 24 * 3600,
            name: "BLACKFRIDAY",
          },
        },
      ],
    };
    const expiringCardSub: StripeSubscription = {
      id: "sub_card",
      status: "active",
      customer: { id: "cus_b", email: "b@b.com" },
      created: 1700000000,
      items: { data: [{ price: { id: "price_b", unit_amount: 2900 } }] },
      default_payment_method: {
        id: "pm_1",
        type: "card",
        card: { brand: "visa", last4: "4242", exp_month: 5, exp_year: 2026 },
      },
    };
    const deps = makeDeps({
      scanAt,
      csvBlobRef: null, // key-only path — no CSV
      activeSubscriptions: [expiredCouponSub, expiringCardSub],
      persistFindings: persist,
    });

    const out = await runScan(RUN, deps);
    expect(out.ok).toBe(true);

    const findings = persist.mock.calls[0]?.[0].findings as Finding[];
    const d8 = findings.find((f) => f.category === "D8");
    const d9 = findings.find((f) => f.category === "D9");
    expect(d8?.stripeObjectId).toBe("sub_coupon");
    expect(d8?.dollarImpactCents).toBe(1000); // 20% of 5000
    expect(d9?.stripeObjectId).toBe("sub_card");
    expect(d9?.dollarImpactCents).toBe(1450); // round(2900 * 0.5)
  });

  it("runs D10 key-only (no CSV): past_due + unpaid subs → uncollected findings", async () => {
    const scanAt = new Date("2026-04-28T12:00:00Z");
    const persist = vi.fn().mockResolvedValue(undefined);
    const pastDueSub: StripeSubscription = {
      id: "sub_pastdue",
      status: "past_due",
      customer: { id: "cus_pd", email: "pd@b.com" },
      created: 1700000000,
      items: { data: [{ price: { id: "price_pd", unit_amount: 2900 } }] },
    };
    const unpaidSub: StripeSubscription = {
      id: "sub_unpaid",
      status: "unpaid",
      customer: { id: "cus_up", email: "up@b.com" },
      created: 1700000000,
      items: { data: [{ price: { id: "price_up", unit_amount: 10000 } }] },
    };
    const deps = makeDeps({
      scanAt,
      csvBlobRef: null, // key-only path — no CSV
      activeSubscriptions: [pastDueSub, unpaidSub],
      persistFindings: persist,
    });

    const out = await runScan(RUN, deps);
    expect(out.ok).toBe(true);

    const findings = persist.mock.calls[0]?.[0].findings as Finding[];
    const pd = findings.find((f) => f.category === "D10" && f.stripeObjectId === "sub_pastdue");
    const up = findings.find((f) => f.category === "D10" && f.stripeObjectId === "sub_unpaid");
    expect(pd?.severity).toBe("high");
    expect(pd?.dollarImpactCents).toBe(1885); // round(2900 * 0.65)
    expect(up?.severity).toBe("critical");
    expect(up?.dollarImpactCents).toBe(9000); // round(10000 * 0.9)
  });

  it("short-circuits when markRunning returns false (Inngest retry on terminal state)", async () => {
    const scanAt = new Date("2026-04-28T12:00:00Z");
    const buildClient = vi.fn();
    const persist = vi.fn().mockResolvedValue(undefined);
    const completed = vi.fn().mockResolvedValue(undefined);
    const deps = makeDeps({
      scanAt,
      buildStripeClient: buildClient,
      markRunning: vi.fn().mockResolvedValue(false),
      persistFindings: persist,
      markCompleted: completed,
    });
    const out = await runScan(RUN, deps);
    expect(out.ok).toBe(true);
    expect(out.findingsCount).toBe(0);
    expect(out.totalLeakageCents).toBe(0);
    // Stripe client never built; no findings persisted; status not re-completed.
    expect(buildClient).not.toHaveBeenCalled();
    expect(persist).not.toHaveBeenCalled();
    expect(completed).not.toHaveBeenCalled();
  });

  it("emits no findings on a clean account and still completes", async () => {
    const scanAt = new Date("2026-04-28T12:00:00Z");
    const events: StripeEvent[] = [
      event({ id: "evt_1", type: "invoice.payment_succeeded", ageHours: 48, pending: 0, scanAt }),
    ];
    const completed = vi.fn().mockResolvedValue(undefined);
    const deps = makeDeps({ events, scanAt, markCompleted: completed });
    const out = await runScan(RUN, deps);
    expect(out.ok).toBe(true);
    expect(out.findingsCount).toBe(0);
    expect(completed).toHaveBeenCalledWith(RUN, {
      findingsCount: 0,
      totalLeakageCents: 0,
      partialErrors: null,
    });
  });

  it("marks the run as failed if loadContext throws (key never decrypts)", async () => {
    const failed = vi.fn().mockResolvedValue(undefined);
    const persist = vi.fn();
    const completed = vi.fn();
    const deps = makeDeps({
      loadContext: vi.fn().mockRejectedValue(new Error("audit_run not found")),
      markFailed: failed,
      persistFindings: persist,
      markCompleted: completed,
    });
    const out = await runScan(RUN, deps);
    expect(out.ok).toBe(false);
    expect(out.errorMessage).toMatch(/not found/);
    expect(failed).toHaveBeenCalledWith(RUN, expect.stringMatching(/not found/));
    expect(persist).not.toHaveBeenCalled();
    expect(completed).not.toHaveBeenCalled();
  });

  it("marks the run as failed if Stripe throws during pagination", async () => {
    const failed = vi.fn().mockResolvedValue(undefined);
    const completed = vi.fn();
    async function* throwingIter(): AsyncGenerator<StripeWebhookEndpoint> {
      throw new Error("Stripe 429");
    }
    const deps = makeDeps({
      buildStripeClient: vi.fn().mockReturnValue(
        buildMockStripeClient({ listWebhookEndpoints: () => throwingIter() }),
      ),
      markFailed: failed,
      markCompleted: completed,
    });
    const out = await runScan(RUN, deps);
    expect(out.ok).toBe(false);
    expect(failed).toHaveBeenCalledWith(RUN, expect.stringMatching(/Stripe 429/));
    expect(completed).not.toHaveBeenCalled();
  });

  it("decrypts the stored Stripe key before instantiating the client", async () => {
    const decrypt = vi.fn().mockResolvedValue("rk_test_real");
    const buildClient = vi.fn().mockReturnValue(buildMockStripeClient());
    const deps = makeDeps({ decryptKey: decrypt, buildStripeClient: buildClient });
    await runScan(RUN, deps);
    expect(decrypt).toHaveBeenCalledWith("ENCRYPTED");
    expect(buildClient).toHaveBeenCalledWith("rk_test_real");
  });

  // ── D5-specific cases ────────────────────────────────────────────────────

  it("runs D5 end-to-end: ghost customer with active sub → critical finding", async () => {
    const persist = vi.fn().mockResolvedValue(undefined);
    const completed = vi.fn().mockResolvedValue(undefined);
    const deps = makeDeps({
      csvBlobRef: "csv-uploads/ws_t/run_t.csv.enc",
      csvRows: [row({ email: "in-csv@example.com" })],
      invoices: [
        invoice({
          id: "in_g",
          customer: "cus_ghost",
          email: "ghost@x.io",
          amount: 4900,
        }),
      ],
      subsByCustomer: new Map([
        [
          "cus_ghost",
          [
            {
              id: "sub_g",
              status: "active",
              customer: "cus_ghost",
              created: 1735689600,
            },
          ],
        ],
      ]),
      persistFindings: persist,
      markCompleted: completed,
    });

    const out = await runScan(RUN, deps);
    expect(out.ok).toBe(true);
    expect(out.findingsCount).toBe(1);
    expect(out.totalLeakageCents).toBe(4900);
    const persisted = persist.mock.calls[0]?.[0];
    expect(persisted.findings[0].category).toBe("D5");
    expect(persisted.findings[0].severity).toBe("critical");
  });

  it("skips D5 entirely when csvBlobRef is null (D2 still runs)", async () => {
    const subsLookup = vi.fn(() => iterate<StripeSubscription>([]));
    const deps = makeDeps({
      csvBlobRef: null,
      invoices: [
        invoice({
          id: "in_g",
          customer: "cus_x",
          email: "ghost@x.io",
          amount: 4900,
        }),
      ],
      buildStripeClient: vi.fn().mockReturnValue(
        buildMockStripeClient({
          listWebhookEndpoints: () =>
            iterate<StripeWebhookEndpoint>([endpoint("we_1")]),
          listPaidInvoicesSince: () =>
            iterate<StripeInvoice>([
              invoice({
                id: "in_g",
                customer: "cus_x",
                email: "ghost@x.io",
                amount: 4900,
              }),
            ]),
          listSubscriptionsForCustomer: subsLookup,
        }),
      ),
    });
    const out = await runScan(RUN, deps);
    expect(out.ok).toBe(true);
    expect(out.findingsCount).toBe(0);
    expect(deps.loadCsv).not.toHaveBeenCalled();
    expect(subsLookup).not.toHaveBeenCalled();
  });

  it("ghost without active sub → high severity (one-time only)", async () => {
    const persist = vi.fn().mockResolvedValue(undefined);
    const deps = makeDeps({
      csvBlobRef: "csv-uploads/x/y.csv.enc",
      csvRows: [row({ email: "other@x.io" })],
      invoices: [
        invoice({
          id: "in_g",
          customer: "cus_onetime",
          email: "g@x.io",
          amount: 1900,
        }),
      ],
      subsByCustomer: new Map([
        [
          "cus_onetime",
          [
            {
              id: "sub_old",
              status: "canceled",
              customer: "cus_onetime",
              created: 1735689600,
            },
          ],
        ],
      ]),
      persistFindings: persist,
    });
    const out = await runScan(RUN, deps);
    expect(out.findingsCount).toBe(1);
    const finding = persist.mock.calls[0]?.[0].findings[0];
    expect(finding.severity).toBe("high");
    expect(finding.dollarImpactCents).toBe(1900);
  });

  it("D5 fan-out: one failed per-customer lookup degrades that customer, not the whole audit", async () => {
    // An AsyncIterable whose first .next() rejects — simulates a per-customer
    // /v1/subscriptions lookup that exhausts retries.
    const throwingSubs = (): AsyncIterable<StripeSubscription> => ({
      [Symbol.asyncIterator]() {
        return {
          next: () =>
            Promise.reject(new Error("stripe 503 on customer subscriptions")),
        };
      },
    });
    const ghostInvoices = [
      invoice({ id: "in_a", customer: "cus_ok", email: "ok@x.io", amount: 5000 }),
      invoice({ id: "in_b", customer: "cus_boom", email: "boom@x.io", amount: 3000 }),
    ];
    const persist = vi.fn().mockResolvedValue(undefined);
    const failed = vi.fn().mockResolvedValue(undefined);
    const deps = makeDeps({
      csvBlobRef: "csv-uploads/ws/run.csv.enc",
      csvRows: [row({ email: "in-csv@example.com" })],
      buildStripeClient: vi.fn().mockReturnValue(
        buildMockStripeClient({
          listWebhookEndpoints: () =>
            iterate<StripeWebhookEndpoint>([endpoint("we_1")]),
          listPaidInvoicesSince: () => iterate<StripeInvoice>(ghostInvoices),
          listSubscriptionsForCustomer: (id: string) =>
            id === "cus_boom"
              ? throwingSubs()
              : iterate<StripeSubscription>([
                  {
                    id: "sub_ok",
                    status: "active",
                    customer: "cus_ok",
                    created: 1735689600,
                  },
                ]),
        }),
      ),
      persistFindings: persist,
      markFailed: failed,
    });

    const out = await runScan(RUN, deps);
    // The audit COMPLETES despite the one throwing lookup (pre-fix: Promise.all
    // rejected → markFailed → every finding discarded).
    expect(out.ok).toBe(true);
    expect(failed).not.toHaveBeenCalled();
    const d5 = persist.mock.calls[0]?.[0].findings.filter(
      (f: { category: string }) => f.category === "D5",
    );
    expect(d5).toHaveLength(2);
    // The failed lookup degrades that ghost to the one-time-only default (high).
    const boom = d5.find(
      (f: { stripeObjectId: string }) => f.stripeObjectId === "cus_boom",
    );
    expect(boom.severity).toBe("high");
    // And the partial failure is surfaced, not swallowed.
    expect(
      out.partialErrors?.some((e: string) =>
        /ghost-status lookups failed/.test(e),
      ),
    ).toBe(true);
  });

  // ── D3-specific cases ────────────────────────────────────────────────────

  it("runs D3 end-to-end: Stripe-active + CSV-canceled → critical finding", async () => {
    const persist = vi.fn().mockResolvedValue(undefined);
    const deps = makeDeps({
      csvBlobRef: "csv-uploads/ws/run.csv.enc",
      csvRows: [
        row({
          externalCustomerId: "cus_match",
          email: "match@x.io",
          status: "canceled",
        }),
      ],
      subscriptionsCreated: [
        {
          id: "sub_d3",
          status: "active",
          customer: { id: "cus_match", email: "match@x.io" },
          created: 1735689600,
        },
      ],
      persistFindings: persist,
    });
    const out = await runScan(RUN, deps);
    expect(out.ok).toBe(true);
    const findings = persist.mock.calls[0]?.[0].findings;
    const d3 = findings.find((f: { category: string }) => f.category === "D3");
    expect(d3).toBeDefined();
    expect(d3.severity).toBe("critical");
    expect(d3.stripeObjectId).toBe("sub_d3");
  });

  it("D3 leaked_service catches an active sub created BEFORE the 90d window (reads the active-subs pull, not just created-since)", async () => {
    const persist = vi.fn().mockResolvedValue(undefined);
    const deps = makeDeps({
      csvBlobRef: "csv-uploads/ws/run.csv.enc",
      csvRows: [
        row({
          externalCustomerId: "cus_old",
          email: "old@x.io",
          status: "canceled",
        }),
      ],
      // Sub is older than 90d → absent from listSubscriptionsCreatedSince,
      // present ONLY in the unwindowed active-subs pull. Pre-fix, D3 read only
      // the created-since pull and missed this critical refund-liability leak.
      subscriptionsCreated: [],
      activeSubscriptions: [
        {
          id: "sub_old_active",
          status: "active",
          customer: { id: "cus_old", email: "old@x.io" },
          created: 1600000000,
        },
      ],
      persistFindings: persist,
    });
    const out = await runScan(RUN, deps);
    expect(out.ok).toBe(true);
    const d3 = persist.mock.calls[0]?.[0].findings.find(
      (f: { category: string }) => f.category === "D3",
    );
    expect(d3).toBeDefined();
    expect(d3.severity).toBe("critical");
    expect(d3.stripeObjectId).toBe("sub_old_active");
  });

  it("skips D3 entirely when csvBlobRef is null (D2 still runs; subs paginator not called)", async () => {
    const subsCreated = vi.fn(() => iterate<StripeSubscription>([]));
    const deps = makeDeps({
      csvBlobRef: null,
      buildStripeClient: vi.fn().mockReturnValue({
        listWebhookEndpoints: () => iterate<StripeWebhookEndpoint>([endpoint("we_1")]),
        listEventsSince: () => iterate<StripeEvent>([]),
        listPaidInvoicesSince: () => iterate<StripeInvoice>([]),
        listSubscriptionsForCustomer: () => iterate<StripeSubscription>([]),
        listSubscriptionsCreatedSince: subsCreated,
        listActiveSubscriptions: () => iterate<StripeSubscription>([]),
      }),
    });
    const out = await runScan(RUN, deps);
    expect(out.ok).toBe(true);
    expect(out.findingsCount).toBe(0);
    expect(subsCreated).not.toHaveBeenCalled();
  });

  it("D3 falls back to email lookup when external_customer_id misses", async () => {
    const persist = vi.fn().mockResolvedValue(undefined);
    const deps = makeDeps({
      csvBlobRef: "csv-uploads/ws/run.csv.enc",
      csvRows: [
        row({
          externalCustomerId: "user_internal_99",
          email: "phantom@x.io",
          status: "active",
        }),
      ],
      subscriptionsCreated: [
        {
          id: "sub_d3_fallback",
          status: "canceled",
          customer: { id: "cus_no_match", email: "phantom@x.io" },
          created: 1735689600,
        },
      ],
      persistFindings: persist,
    });
    const out = await runScan(RUN, deps);
    const d3 = persist.mock.calls[0]?.[0].findings.find(
      (f: { category: string }) => f.category === "D3",
    );
    expect(d3).toBeDefined();
    expect(d3.severity).toBe("high");
    expect(d3.csvRowExternalId).toBe("user_internal_99");
  });

  it("runs D6 end-to-end: past_due Stripe sub + active CSV + no flag → high finding", async () => {
    const persist = vi.fn().mockResolvedValue(undefined);
    const deps = makeDeps({
      csvBlobRef: "csv-uploads/ws/run.csv.enc",
      csvRows: [
        row({
          externalCustomerId: "cus_dunning",
          email: "dunning@x.io",
          status: "active",
          mrrCents: 2900,
        }),
      ],
      activeSubscriptions: [
        {
          id: "sub_d6",
          status: "past_due",
          customer: { id: "cus_dunning", email: "dunning@x.io" },
          created: 1735689600,
        },
      ],
      persistFindings: persist,
    });
    const out = await runScan(RUN, deps);
    expect(out.ok).toBe(true);
    const findings = persist.mock.calls[0]?.[0].findings;
    const d6 = findings.find((f: { category: string }) => f.category === "D6");
    expect(d6).toBeDefined();
    expect(d6.severity).toBe("high");
    expect(d6.stripeObjectId).toBe("sub_d6");
    // 2900 * 0.65 = 1885
    expect(d6.dollarImpactCents).toBe(1885);
  });

  it("catches drift on a sub created BEFORE the 90d window (reads the active-subs pull, not created-since)", async () => {
    // Regression for the windowing fix: D6/D7/D4 read the unwindowed
    // active-subscriptions pull, so a sub created >90 days ago — absent from
    // listSubscriptionsCreatedSince — still gets cross-checked against the CSV.
    const persist = vi.fn().mockResolvedValue(undefined);
    const deps = makeDeps({
      csvBlobRef: "csv-uploads/ws/run.csv.enc",
      csvRows: [
        row({
          externalCustomerId: "cus_old",
          email: "old@x.io",
          status: "active",
          mrrCents: 2900,
        }),
      ],
      // The windowed pull is EMPTY (sub predates the 90d window); it exists
      // only in the active-subs pull.
      subscriptionsCreated: [],
      activeSubscriptions: [
        {
          id: "sub_old",
          status: "past_due",
          customer: { id: "cus_old", email: "old@x.io" },
          created: 1600000000, // ~2020 — far outside any creation window
        },
      ],
      persistFindings: persist,
    });
    const out = await runScan(RUN, deps);
    expect(out.ok).toBe(true);
    const findings = persist.mock.calls[0]?.[0].findings;
    const d6 = findings.find((f: { category: string }) => f.category === "D6");
    expect(d6).toBeDefined();
    expect(d6.stripeObjectId).toBe("sub_old");
  });

  it("runs D7 end-to-end: trialing sub trial_end drifts >24h from CSV → high finding", async () => {
    const persist = vi.fn().mockResolvedValue(undefined);
    const cpe = new Date("2026-05-01T00:00:00Z");
    const trialEndEpoch = Math.floor(cpe.getTime() / 1000) + 7 * 24 * 3600; // 7d off
    const deps = makeDeps({
      csvBlobRef: "csv-uploads/ws/run.csv.enc",
      csvRows: [
        row({
          externalCustomerId: "cus_drift",
          email: "drift@x.io",
          status: "active",
          currentPeriodEnd: cpe,
          mrrCents: 2900,
        }),
      ],
      activeSubscriptions: [
        {
          id: "sub_d7",
          status: "trialing",
          customer: { id: "cus_drift", email: "drift@x.io" },
          created: 1735689600,
          trial_end: trialEndEpoch,
        },
      ],
      persistFindings: persist,
    });
    const out = await runScan(RUN, deps);
    expect(out.ok).toBe(true);
    const findings = persist.mock.calls[0]?.[0].findings;
    const d7 = findings.find((f: { category: string }) => f.category === "D7");
    expect(d7).toBeDefined();
    expect(d7.severity).toBe("high");
    expect(d7.stripeObjectId).toBe("sub_d7");
    // 2900 * 0.2 = 580
    expect(d7.dollarImpactCents).toBe(580);
  });

  it("D7 suppresses when stripe + csv current_period_end agree (within 24h tolerance)", async () => {
    const persist = vi.fn().mockResolvedValue(undefined);
    const cpe = new Date("2026-05-01T00:00:00Z");
    const cpeEpoch = Math.floor(cpe.getTime() / 1000) + 6 * 3600; // 6h off → within tolerance
    const deps = makeDeps({
      csvBlobRef: "csv-uploads/ws/run.csv.enc",
      csvRows: [
        row({
          externalCustomerId: "cus_aligned",
          email: "aligned@x.io",
          status: "active",
          currentPeriodEnd: cpe,
          mrrCents: 2900,
        }),
      ],
      activeSubscriptions: [
        {
          id: "sub_aligned",
          status: "active",
          customer: { id: "cus_aligned", email: "aligned@x.io" },
          created: 1735689600,
          current_period_end: cpeEpoch,
        },
      ],
      persistFindings: persist,
    });
    const out = await runScan(RUN, deps);
    expect(out.ok).toBe(true);
    const findings = persist.mock.calls[0]?.[0].findings;
    expect(findings.every((f: { category: string }) => f.category !== "D7")).toBe(
      true,
    );
  });

  it("D6 suppresses when CSV is_payment_failed=true (app already knows)", async () => {
    const persist = vi.fn().mockResolvedValue(undefined);
    const deps = makeDeps({
      csvBlobRef: "csv-uploads/ws/run.csv.enc",
      csvRows: [
        row({
          externalCustomerId: "cus_known",
          email: "known@x.io",
          status: "active",
          mrrCents: 2900,
          isPaymentFailed: true,
        }),
      ],
      activeSubscriptions: [
        {
          id: "sub_known",
          status: "past_due",
          customer: { id: "cus_known", email: "known@x.io" },
          created: 1735689600,
        },
      ],
      persistFindings: persist,
    });
    const out = await runScan(RUN, deps);
    expect(out.ok).toBe(true);
    const findings = persist.mock.calls[0]?.[0].findings;
    expect(findings.every((f: { category: string }) => f.category !== "D6")).toBe(
      true,
    );
  });

  it("C11: ghost-sub fan-out is capped at 10 concurrent calls", async () => {
    // 25 paid invoices from customers NOT in the CSV → 25 ghosts → would
    // previously fan out 25 concurrent listSubscriptionsForCustomer calls.
    // Capped at 10. Track in-flight count by toggling a counter inside
    // the mock listSubscriptionsForCustomer.
    let inFlight = 0;
    let maxInFlight = 0;
    async function* slowSubsForCustomer(): AsyncGenerator<StripeSubscription> {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      // Tiny delay so concurrent calls overlap measurably.
      await new Promise<void>((r) => setTimeout(r, 5));
      inFlight--;
      // Yield a single canceled sub so classifyGhostStatus has data.
      yield {
        id: `sub_${Math.random()}`,
        status: "canceled" as const,
        customer: "cus_x",
        created: 1735689600,
      };
    }
    const ghostInvoices: StripeInvoice[] = Array.from({ length: 25 }, (_, i) => ({
      id: `in_${i}`,
      status: "paid",
      amount_paid: 1000,
      created: 1735689600 + i,
      customer: { id: `cus_ghost_${i}`, email: `ghost${i}@x.io` },
    }));
    const persist = vi.fn().mockResolvedValue(undefined);
    const deps = makeDeps({
      csvBlobRef: "csv-uploads/ws/run.csv.enc",
      csvRows: [], // Every invoice customer is a ghost.
      buildStripeClient: vi.fn().mockReturnValue(
        buildMockStripeClient({
          listWebhookEndpoints: () => iterate([endpoint("we_1")]),
          listEventsSince: () => iterate<StripeEvent>([]),
          listPaidInvoicesSince: () => iterate(ghostInvoices),
          listSubscriptionsForCustomer: () => slowSubsForCustomer(),
          listSubscriptionsCreatedSince: () => iterate<StripeSubscription>([]),
        }),
      ),
      persistFindings: persist,
    });
    await runScan(RUN, deps);
    expect(maxInFlight).toBeGreaterThan(0);
    expect(maxInFlight).toBeLessThanOrEqual(10);
  });

  it("C3: D6 + D7 fire on same sub → totalLeakageCents = max, not sum", async () => {
    // Same past_due sub with drifted current_period_end. D6 (high, 0.65 churn)
    // and D7 (high, 0.20 churn) both fire on sub.id. Per C3 fix, leakage rolls
    // up via max-per-stripeObjectId so D6's 1885¢ wins over D7's 580¢.
    const persist = vi.fn().mockResolvedValue(undefined);
    const completed = vi.fn().mockResolvedValue(undefined);
    const cpeDriftEpoch = Math.floor(
      new Date("2026-04-28T12:00:00Z").getTime() / 1000,
    ) + 7 * 24 * 3600;
    const deps = makeDeps({
      scanAt: new Date("2026-04-28T12:00:00Z"),
      csvBlobRef: "csv-uploads/ws/run.csv.enc",
      csvRows: [
        row({
          externalCustomerId: "cus_dual",
          email: "dual@x.io",
          status: "active",
          mrrCents: 2900,
          currentPeriodEnd: new Date("2026-04-28T12:00:00Z"),
        }),
      ],
      activeSubscriptions: [
        {
          id: "sub_dual",
          status: "past_due",
          customer: { id: "cus_dual", email: "dual@x.io" },
          created: 1735689600,
          current_period_end: cpeDriftEpoch,
        },
      ],
      persistFindings: persist,
      markCompleted: completed,
    });
    await runScan(RUN, deps);
    const findings: Finding[] = persist.mock.calls[0]?.[0].findings;
    const onSub = findings.filter((f) => f.stripeObjectId === "sub_dual");
    // D6 (dunning) + D7 (period) cross-check the CSV; D10 (uncollected) also
    // fires key-only on the same past_due sub — all three now read the
    // active-subs pull, and all three are correct, distinct findings. (D10's
    // impact is $0 here since this fixture carries no price item.)
    expect(onSub.map((f) => f.category).sort()).toEqual(["D10", "D6", "D7"]);
    const d6Impact = onSub.find((f) => f.category === "D6")!.dollarImpactCents;
    const d7Impact = onSub.find((f) => f.category === "D7")!.dollarImpactCents;
    expect(d6Impact).toBe(Math.round(2900 * 0.65)); // 1885
    expect(d7Impact).toBe(Math.round(2900 * 0.2)); // 580
    // Leakage rollup: max per stripeObjectId, NOT the sum. max(1885, 580, 0) = 1885.
    expect(persist.mock.calls[0]?.[0].totalLeakageCents).toBe(d6Impact);
    expect(completed.mock.calls[0]?.[1].totalLeakageCents).toBe(d6Impact);
  });

  it("threads the audit's column mapping from loadContext into loadCsv", async () => {
    const mapping: ColumnMapping = { user_id: "external_customer_id" };
    const loadCsv = vi.fn().mockResolvedValue(buildIndexedCsv([]));
    const deps = makeDeps({
      csvBlobRef: "csv-uploads/ws/run.csv.enc",
      columnMapping: mapping,
      loadCsv,
    });
    await runScan(RUN, deps);
    expect(loadCsv).toHaveBeenCalledWith("csv-uploads/ws/run.csv.enc", mapping);
  });

  // ── R4 partial-failure cases ─────────────────────────────────────────────

  it("R4: CSV loadCsv rejects → D2 still produces findings, D5/D3 skip", async () => {
    const scanAt = new Date("2026-04-28T12:00:00Z");
    const events: StripeEvent[] = [
      event({ id: "evt_x", type: "customer.subscription.deleted", ageHours: 48, pending: 1, scanAt }),
    ];
    const persist = vi.fn().mockResolvedValue(undefined);
    const completed = vi.fn().mockResolvedValue(undefined);
    const deps = makeDeps({
      scanAt,
      events,
      csvBlobRef: "csv-uploads/ws/run.csv.enc",
      loadCsv: vi.fn().mockRejectedValue(new Error("csv decrypt failed")),
      persistFindings: persist,
      markCompleted: completed,
    });
    const out = await runScan(RUN, deps);
    expect(out.ok).toBe(true);
    // D2 (endpoint) + D1 partial-confidence (CSV decrypt failed → D1 falls back
    // to the no-CSV path, which fires on the same stuck event).
    expect(out.findingsCount).toBe(2);
    expect(out.partialErrors).toBeDefined();
    expect(out.partialErrors?.some((m) => m.startsWith("loadCsv:"))).toBe(true);
    const findings = persist.mock.calls[0]?.[0].findings;
    const cats = new Set(findings.map((f: Finding) => f.category));
    expect(cats).toEqual(new Set(["D2", "D1"]));
    // C2: partialErrors must be persisted via markCompleted, not just returned
    // in the in-memory result. Otherwise the audit_runs row says "completed"
    // with no warning to the founder.
    const completedArg = completed.mock.calls[0]?.[1];
    expect(completedArg.partialErrors).toEqual(out.partialErrors);
  });

  it("/cso 2026-05-02 #1: markFailed errorMessage is PII-scrubbed", async () => {
    const scanAt = new Date("2026-04-28T12:00:00Z");
    const failed = vi.fn().mockResolvedValue(undefined);
    // Stripe-style error embedding a customer ID + email — modelling what
    // describeError(err) would extract from a real Stripe SDK throw.
    const piiyError = new Error(
      "Stripe 401: invalid api key rk_test_zzz for cus_XYZ987abc (user@example.com)",
    );
    const deps = makeDeps({
      scanAt,
      // Force the inner try-block to throw by making decryptKey reject —
      // runScan's outer catch (line ~360) will write to markFailed.
      decryptKey: vi.fn().mockImplementation(() => {
        throw piiyError;
      }),
      markFailed: failed,
    });
    const out = await runScan(RUN, deps);
    expect(out.ok).toBe(false);
    expect(failed).toHaveBeenCalledOnce();
    const persistedMsg = failed.mock.calls[0]?.[1] as string;
    expect(persistedMsg).not.toContain("cus_XYZ987abc");
    expect(persistedMsg).not.toContain("user@example.com");
    expect(persistedMsg).not.toContain("rk_test_zzz");
    expect(persistedMsg).toContain("[REDACTED:STRIPE_ID]");
    expect(persistedMsg).toContain("[REDACTED:EMAIL]");
    expect(persistedMsg).toContain("[REDACTED:STRIPE_KEY]");
    // Same redaction must reach the in-process caller via RunScanResult.
    expect(out.errorMessage).toBe(persistedMsg);
  });

  it("R4 / C2: partialErrors entries are PII-scrubbed before persistence", async () => {
    const scanAt = new Date("2026-04-28T12:00:00Z");
    const persist = vi.fn().mockResolvedValue(undefined);
    const completed = vi.fn().mockResolvedValue(undefined);
    // Stripe-style error body that would normally embed a customer ID.
    const piiyError = new Error("Stripe 404: No such customer cus_XYZ987abc for user@example.com");
    const deps = makeDeps({
      scanAt,
      csvBlobRef: "csv-uploads/ws/run.csv.enc",
      loadCsv: vi.fn().mockRejectedValue(piiyError),
      persistFindings: persist,
      markCompleted: completed,
    });
    await runScan(RUN, deps);
    const completedArg = completed.mock.calls[0]?.[1];
    const persisted: string[] = completedArg.partialErrors;
    expect(persisted).toBeDefined();
    expect(persisted.length).toBe(1);
    expect(persisted[0]).not.toContain("cus_XYZ987abc");
    expect(persisted[0]).not.toContain("user@example.com");
    expect(persisted[0]).toContain("[REDACTED:STRIPE_ID]");
    expect(persisted[0]).toContain("[REDACTED:EMAIL]");
  });

  it("R4: listSubscriptionsCreatedSince rejects (D3-only pull) → D5/D6/D7/D4 still run on their own inputs", async () => {
    // Bug #3: the CSV-gated block required the windowed created-since pull to
    // succeed, but ONLY D3 consumes it. D5 reads invoices, D6/D7/D4 read the
    // active-subs pull. A 503 on the windowed pull used to skip all four and
    // mark the run falsely-clean. After the gate split, only D3 is skipped.
    const persist = vi.fn().mockResolvedValue(undefined);
    async function* throwCreated(): AsyncGenerator<StripeSubscription> {
      throw new Error("Stripe 503 created-since");
    }
    const deps = makeDeps({
      csvBlobRef: "csv-uploads/ws/run.csv.enc",
      csvRows: [
        row({
          externalCustomerId: "cus_X",
          email: "x@x.io",
          status: "active",
          mrrCents: 2900,
        }),
      ],
      buildStripeClient: vi.fn().mockReturnValue(
        buildMockStripeClient({
          listWebhookEndpoints: () => iterate([endpoint("we_1")]),
          listEventsSince: () => iterate<StripeEvent>([]),
          listPaidInvoicesSince: () => iterate<StripeInvoice>([]),
          listSubscriptionsCreatedSince: () => throwCreated(),
          listActiveSubscriptions: () =>
            iterate<StripeSubscription>([
              {
                id: "sub_d6",
                status: "past_due",
                customer: { id: "cus_X", email: "x@x.io" },
                created: 1735689600,
              },
            ]),
        }),
      ),
      persistFindings: persist,
    });
    const out = await runScan(RUN, deps);
    expect(out.ok).toBe(true);
    expect(
      out.partialErrors?.some((m) =>
        m.startsWith("listSubscriptionsCreatedSince:"),
      ),
    ).toBe(true);
    const findings = persist.mock.calls[0]?.[0].findings;
    // D6 fires off the active-subs pull even though the windowed pull failed.
    const d6 = findings.find((f: { category: string }) => f.category === "D6");
    expect(d6).toBeDefined();
    expect(d6.dollarImpactCents).toBe(1885); // 2900 * 0.65
    // D3 — the sole consumer of the failed pull — is the only one skipped.
    expect(findings.every((f: { category: string }) => f.category !== "D3")).toBe(
      true,
    );
  });

  it("R4: listPaidInvoicesSince rejects → D5 skipped, D2 runs", async () => {
    const scanAt = new Date("2026-04-28T12:00:00Z");
    const persist = vi.fn().mockResolvedValue(undefined);
    async function* throwInvoices(): AsyncGenerator<StripeInvoice> {
      throw new Error("Stripe 503 invoices");
    }
    const deps = makeDeps({
      scanAt,
      csvBlobRef: "csv-uploads/ws/run.csv.enc",
      csvRows: [row({ email: "in-csv@example.com" })],
      buildStripeClient: vi.fn().mockReturnValue(
        buildMockStripeClient({
          listWebhookEndpoints: () => iterate([endpoint("we_1")]),
          listEventsSince: () => iterate<StripeEvent>([]),
          listPaidInvoicesSince: () => throwInvoices(),
          listSubscriptionsCreatedSince: () => iterate<StripeSubscription>([]),
        }),
      ),
      persistFindings: persist,
    });
    const out = await runScan(RUN, deps);
    expect(out.ok).toBe(true);
    expect(out.partialErrors?.some((m) => m.startsWith("listPaidInvoicesSince:"))).toBe(
      true,
    );
    // D5 must not have produced findings (its inputs failed)
    const findings = persist.mock.calls[0]?.[0].findings;
    expect(findings.every((f: { category: string }) => f.category !== "D5")).toBe(true);
  });

  it("R4: endpoints/events Stripe failure still aborts the audit (phase 1a is required)", async () => {
    const failed = vi.fn().mockResolvedValue(undefined);
    const completed = vi.fn();
    async function* throwingEndpoints(): AsyncGenerator<StripeWebhookEndpoint> {
      throw new Error("Stripe 503 endpoints");
    }
    const deps = makeDeps({
      buildStripeClient: vi.fn().mockReturnValue(
        buildMockStripeClient({ listWebhookEndpoints: () => throwingEndpoints() }),
      ),
      markFailed: failed,
      markCompleted: completed,
    });
    const out = await runScan(RUN, deps);
    expect(out.ok).toBe(false);
    expect(failed).toHaveBeenCalled();
    expect(completed).not.toHaveBeenCalled();
  });

  // ── D4-specific cases ────────────────────────────────────────────────────

  it("runs D4 end-to-end: derives plan map and emits high finding for the off-plan sub", async () => {
    const persist = vi.fn().mockResolvedValue(undefined);
    const setMap = vi.fn().mockResolvedValue(undefined);
    // 3 customers on plan_code=pro: 2 on price_pro, 1 on price_legacy.
    // Modal share = 2/3 ≈ 0.67, BELOW threshold (0.70). Need 4 to clear it.
    // Use 4 customers: 3 price_pro + 1 price_legacy → modal share 0.75.
    const proRows = ["a", "b", "c", "d"].map((id) =>
      row({
        externalCustomerId: `cus_${id}`,
        email: `${id}@x.io`,
        planCode: "pro",
        status: "active",
        mrrCents: 2900,
      }),
    );
    const subs: StripeSubscription[] = [
      {
        id: "sub_a",
        status: "active",
        customer: { id: "cus_a", email: "a@x.io" },
        created: 1735689600,
        items: { data: [{ price: { id: "price_pro" } }] },
      },
      {
        id: "sub_b",
        status: "active",
        customer: { id: "cus_b", email: "b@x.io" },
        created: 1735689600,
        items: { data: [{ price: { id: "price_pro" } }] },
      },
      {
        id: "sub_c",
        status: "active",
        customer: { id: "cus_c", email: "c@x.io" },
        created: 1735689600,
        items: { data: [{ price: { id: "price_pro" } }] },
      },
      // The drift case: cus_d on plan_code=pro but Stripe billed against legacy.
      {
        id: "sub_d",
        status: "active",
        customer: { id: "cus_d", email: "d@x.io" },
        created: 1735689600,
        items: { data: [{ price: { id: "price_legacy" } }] },
      },
    ];
    const deps = makeDeps({
      csvBlobRef: "csv-uploads/ws/run.csv.enc",
      csvRows: proRows,
      activeSubscriptions: subs,
      persistFindings: persist,
      setAuditPlanMap: setMap.mockResolvedValue(true),
    });
    const out = await runScan(RUN, deps);
    expect(out.ok).toBe(true);
    const findings = persist.mock.calls[0]?.[0].findings;
    const d4 = findings.find((f: { category: string }) => f.category === "D4");
    expect(d4).toBeDefined();
    expect(d4.severity).toBe("high");
    expect(d4.stripeObjectId).toBe("sub_d");
    expect(d4.csvRowExternalId).toBe("cus_d");
    // 2900 * 0.10 = 290
    expect(d4.dollarImpactCents).toBe(290);
    // Map persisted with the modal pro → price_pro mapping.
    expect(setMap).toHaveBeenCalledOnce();
    expect(setMap.mock.calls[0]?.[0]).toBe(AUDIT);
    expect(setMap.mock.calls[0]?.[1]).toEqual({ pro: "price_pro" });
  });

  it("D4 silent when sample <3 → setAuditPlanMap not called, no findings", async () => {
    const persist = vi.fn().mockResolvedValue(undefined);
    const setMap = vi.fn().mockResolvedValue(undefined);
    const deps = makeDeps({
      csvBlobRef: "csv-uploads/ws/run.csv.enc",
      csvRows: [
        row({ externalCustomerId: "cus_a", email: "a@x.io", planCode: "pro" }),
        row({ externalCustomerId: "cus_b", email: "b@x.io", planCode: "pro" }),
      ],
      activeSubscriptions: [
        {
          id: "sub_a",
          status: "active",
          customer: { id: "cus_a", email: "a@x.io" },
          created: 1735689600,
          items: { data: [{ price: { id: "price_pro" } }] },
        },
        {
          id: "sub_b",
          status: "active",
          customer: { id: "cus_b", email: "b@x.io" },
          created: 1735689600,
          items: { data: [{ price: { id: "price_legacy" } }] },
        },
      ],
      persistFindings: persist,
      setAuditPlanMap: setMap,
    });
    const out = await runScan(RUN, deps);
    expect(out.ok).toBe(true);
    const findings = persist.mock.calls[0]?.[0].findings;
    expect(findings.every((f: { category: string }) => f.category !== "D4")).toBe(true);
    expect(setMap).not.toHaveBeenCalled();
  });

  it("C1: setAuditPlanMap fires AFTER persistFindings + markCompleted", async () => {
    // Regression guard for C1: a transient DB error on the plan-map write
    // should not be able to discard findings from an otherwise-successful
    // run. Ordering is the lock.
    const callOrder: string[] = [];
    const persist = vi
      .fn()
      .mockImplementation(async () => {
        callOrder.push("persistFindings");
      });
    const completed = vi
      .fn()
      .mockImplementation(async () => {
        callOrder.push("markCompleted");
      });
    const setMap = vi.fn().mockImplementation(async () => {
      callOrder.push("setAuditPlanMap");
      return true;
    });
    const subs: StripeSubscription[] = ["a", "b", "c", "d"].map((id) => ({
      id: `sub_${id}`,
      status: "active",
      customer: { id: `cus_${id}`, email: `${id}@x.io` },
      created: 1735689600,
      items: { data: [{ price: { id: "price_pro" } }] },
    }));
    const deps = makeDeps({
      csvBlobRef: "csv-uploads/ws/run.csv.enc",
      csvRows: ["a", "b", "c", "d"].map((id) =>
        row({ externalCustomerId: `cus_${id}`, email: `${id}@x.io`, planCode: "pro" }),
      ),
      activeSubscriptions: subs,
      persistFindings: persist,
      markCompleted: completed,
      setAuditPlanMap: setMap,
    });
    await runScan(RUN, deps);
    const persistIdx = callOrder.indexOf("persistFindings");
    const completedIdx = callOrder.indexOf("markCompleted");
    const setMapIdx = callOrder.indexOf("setAuditPlanMap");
    expect(persistIdx).toBeGreaterThanOrEqual(0);
    expect(completedIdx).toBeGreaterThan(persistIdx);
    expect(setMapIdx).toBeGreaterThan(completedIdx);
  });

  it("C1: persistFindings throwing does NOT trigger setAuditPlanMap", async () => {
    const setMap = vi.fn().mockResolvedValue(true);
    const failed = vi.fn().mockResolvedValue(undefined);
    const subs: StripeSubscription[] = ["a", "b", "c"].map((id) => ({
      id: `sub_${id}`,
      status: "active",
      customer: { id: `cus_${id}`, email: `${id}@x.io` },
      created: 1735689600,
      items: { data: [{ price: { id: "price_pro" } }] },
    }));
    const deps = makeDeps({
      csvBlobRef: "csv-uploads/ws/run.csv.enc",
      csvRows: ["a", "b", "c"].map((id) =>
        row({ externalCustomerId: `cus_${id}`, email: `${id}@x.io`, planCode: "pro" }),
      ),
      activeSubscriptions: subs,
      persistFindings: vi.fn().mockRejectedValue(new Error("DB write failed")),
      markFailed: failed,
      setAuditPlanMap: setMap,
    });
    const out = await runScan(RUN, deps);
    expect(out.ok).toBe(false);
    expect(failed).toHaveBeenCalled();
    expect(setMap).not.toHaveBeenCalled();
  });

  it("C1: setAuditPlanMap throwing post-completion does NOT mark audit failed", async () => {
    // Logged-only side cache: if the map write fails after markCompleted,
    // the audit stays completed — we just don't have the inferred map.
    const completed = vi.fn().mockResolvedValue(undefined);
    const failed = vi.fn().mockResolvedValue(undefined);
    const subs: StripeSubscription[] = ["a", "b", "c"].map((id) => ({
      id: `sub_${id}`,
      status: "active",
      customer: { id: `cus_${id}`, email: `${id}@x.io` },
      created: 1735689600,
      items: { data: [{ price: { id: "price_pro" } }] },
    }));
    const deps = makeDeps({
      csvBlobRef: "csv-uploads/ws/run.csv.enc",
      csvRows: ["a", "b", "c"].map((id) =>
        row({ externalCustomerId: `cus_${id}`, email: `${id}@x.io`, planCode: "pro" }),
      ),
      activeSubscriptions: subs,
      markCompleted: completed,
      markFailed: failed,
      setAuditPlanMap: vi.fn().mockRejectedValue(new Error("setAuditPlanMap exploded")),
    });
    const out = await runScan(RUN, deps);
    expect(out.ok).toBe(true);
    expect(completed).toHaveBeenCalledOnce();
    expect(failed).not.toHaveBeenCalled();
  });

  it("D1 with CSV: invoice.payment_succeeded for an unknown customer → critical finding", async () => {
    const scanAt = new Date("2026-04-28T12:00:00Z");
    const events: StripeEvent[] = [
      {
        id: "evt_paid",
        type: "invoice.payment_succeeded",
        created: Math.floor(scanAt.getTime() / 1000) - 3600,
        pending_webhooks: 0,
        request: null,
        data: { object: { id: "in_paid", customer: "cus_unknown" } },
      },
    ];
    const persist = vi.fn().mockResolvedValue(undefined);
    const deps = makeDeps({
      scanAt,
      events,
      csvBlobRef: "csv-uploads/ws/run.csv.enc",
      csvRows: [row({ externalCustomerId: "cus_known", email: "known@x.io" })],
      persistFindings: persist,
    });
    const out = await runScan(RUN, deps);
    expect(out.ok).toBe(true);
    const findings: Finding[] = persist.mock.calls[0]?.[0].findings;
    const d1 = findings.find((f) => f.category === "D1");
    expect(d1).toBeDefined();
    expect(d1?.severity).toBe("critical");
    expect(d1?.stripeObjectType).toBe("invoice");
    expect(d1?.stripeObjectId).toBe("in_paid");
    expect(d1?.csvRowExternalId).toBeNull();
  });
});
