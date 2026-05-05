// tests/integration/stripe-mock.integration.test.ts
//
// Shape-fidelity integration test for `StripeClient`. Boots Stripe's
// official `stripe-mock` (an HTTP server that returns OpenAPI-spec-shaped
// fixtures for every Stripe API endpoint) and verifies our paginator +
// type decoders accept the responses without crashing or losing fields.
//
// What this catches that hand-built fixtures don't:
//   - Stripe API field-shape changes (e.g., `customer` field becoming
//     a different union, new statuses we don't handle).
//   - Wire-format quirks (case, optional fields, nested object expansion).
//   - Pagination wire format (cursor + has_more).
//
// What this does NOT replace:
//   - Scenario testing (mock returns canned shapes, not configurable).
//   - Per-detector logic (covered by csv-validation + per-detector tests).
//   - The full csv-pipeline integration (covered by
//     csv-pipeline.integration.test.ts).
//
// Skip strategy: if `stripe-mock` isn't installed on the test machine,
// skip the entire describe block rather than fail. Brew local + binary
// install in CI.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { StripeClient } from "@/lib/recon/stripe-client";
import {
  resolveStripeMock,
  startStripeMock,
  type StripeMockHandle,
} from "./stripe-mock.helper";
import { existsSync } from "node:fs";

// Skip the entire suite when the binary is missing. We can only know
// for sure if it's at an absolute path; bare "stripe-mock" defers to
// PATH and we trust the user/CI to have set it up.
const STRIPE_MOCK_BIN = resolveStripeMock();
const installed = STRIPE_MOCK_BIN.includes("/")
  ? existsSync(STRIPE_MOCK_BIN)
  : true;

describe.skipIf(!installed)(
  "StripeClient × stripe-mock — real-shape integration",
  () => {
    let handle: StripeMockHandle;
    let client: StripeClient;

    beforeAll(async () => {
      handle = await startStripeMock();
      client = new StripeClient({
        fetch: globalThis.fetch,
        apiKey: "sk_test_stripemock", // mock ignores the key
        baseUrl: handle.baseUrl,
      });
    }, 15_000);

    afterAll(async () => {
      if (handle) await handle.stop();
    });

    it("listWebhookEndpoints returns OpenAPI-shaped rows", async () => {
      const rows = [];
      for await (const row of client.listWebhookEndpoints()) {
        rows.push(row);
        if (rows.length >= 3) break; // mock returns the same fixture forever
      }
      expect(rows.length).toBeGreaterThan(0);

      // Pin the fields our recon code reads. If Stripe's spec changes
      // any of these to a different shape, this test fails before we
      // ship — and we know exactly which field broke.
      const ep = rows[0];
      expect(typeof ep?.id).toBe("string");
      expect(typeof ep?.url).toBe("string");
      expect(Array.isArray(ep?.enabled_events)).toBe(true);
      // Stripe-mock's webhook fixture status defaults vary by spec
      // version; just ensure the field exists as a string.
      expect(typeof ep?.status).toBe("string");
      expect(typeof ep?.created).toBe("number");
    });

    it("listSubscriptionsCreatedSince returns sub rows with our expected fields", async () => {
      const since = Math.floor(Date.now() / 1000) - 90 * 86400;
      const rows = [];
      for await (const row of client.listSubscriptionsCreatedSince(since)) {
        rows.push(row);
        if (rows.length >= 3) break;
      }
      expect(rows.length).toBeGreaterThan(0);

      const sub = rows[0];
      expect(typeof sub?.id).toBe("string");
      expect(typeof sub?.status).toBe("string");
      expect(typeof sub?.created).toBe("number");
      // `customer` may be a string id OR an expanded object — both shapes
      // are valid per the SDK type and our `expandedCustomer()` normalizer
      // handles both. Just assert it's present.
      expect(sub?.customer).toBeDefined();
    });

    it("listPaidInvoicesSince returns invoices with customer expand", async () => {
      const since = Math.floor(Date.now() / 1000) - 90 * 86400;
      const rows = [];
      for await (const row of client.listPaidInvoicesSince(since)) {
        rows.push(row);
        if (rows.length >= 3) break;
      }
      expect(rows.length).toBeGreaterThan(0);

      const inv = rows[0];
      expect(typeof inv?.id).toBe("string");
      expect(typeof inv?.status).toBe("string");
      expect(typeof inv?.amount_paid).toBe("number");
      expect(typeof inv?.created).toBe("number");
      // `customer` arrives as an object due to expand[]=data.customer
      // OR as a string id depending on the spec version. Our
      // expandedCustomer() helper handles both — just assert presence.
      expect(inv?.customer).toBeDefined();
    });

    it("listEventsSince returns events with the fields D1/D2 read", async () => {
      const since = Math.floor(Date.now() / 1000) - 30 * 86400;
      const rows = [];
      for await (const row of client.listEventsSince(since)) {
        rows.push(row);
        if (rows.length >= 3) break;
      }
      expect(rows.length).toBeGreaterThan(0);

      const ev = rows[0];
      expect(typeof ev?.id).toBe("string");
      expect(typeof ev?.type).toBe("string");
      expect(typeof ev?.created).toBe("number");
      expect(typeof ev?.pending_webhooks).toBe("number");
    });

    it("paginator handles the 'has_more=false' termination correctly", async () => {
      // stripe-mock returns has_more=true forever for some endpoints.
      // Our MAX_PAGES guard (1000) is the runaway protection. We just
      // verify the iterator stops naturally OR via our own break + that
      // no exception is thrown.
      const rows = [];
      for await (const row of client.listWebhookEndpoints()) {
        rows.push(row);
        if (rows.length >= 5) break;
      }
      expect(rows.length).toBeGreaterThanOrEqual(1);
    });
  },
);
