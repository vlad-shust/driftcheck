// src/app/page.tsx — landing v0
//
// Locked copy per the master build plan §6 (D1) + §8 (launch playbook):
//   - Tagline: "Stripe says you got paid. Your app says they're locked out. We find the gap."
//   - Hero anchors: "$2,300 leaked silently for 11 months" / "$29,400/year per 1,000 subscribers"
//   - CTA: "Paste your Stripe read-only key → branded PDF in under 10 minutes"
//
// The form posts (multipart/form-data) to /api/audit.

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const BRAND_COLOR = "#1E3A8A"; // §7.7 single deep-blue accent

const ANCHORS: ReadonlyArray<{ headline: string; sub: string }> = [
  {
    headline: "$2,300",
    sub: "leaked silently for 11 months — one founder's actual webhook silent-fail",
  },
  {
    headline: "$29,400 / yr",
    sub: "revenue leak per 1,000 subscribers at a 5% webhook-fail rate",
  },
  {
    headline: "7 detectors",
    sub: "webhook silent-fail, delivery, sub state, plan/price, ghost customer, dunning, trial",
  },
  {
    headline: "Read-only",
    sub: "restricted key, never write access. Revoke any time from your Stripe dashboard.",
  },
];

const FAQ: ReadonlyArray<{ q: string; a: string }> = [
  {
    q: "Is the Stripe key safe?",
    a: "Yes. We require a restricted key with read-only scopes and reject anything else on submit. Keys are encrypted at rest with libsodium sealed_box; only the worker that runs your audit can decrypt. You can revoke the key in your Stripe dashboard at any moment.",
  },
  {
    q: "Will you store my CSV?",
    a: "We encrypt the CSV blob before it touches storage and hard-delete it after 30 days. We never share or analyse it for any purpose other than your own audit.",
  },
  {
    q: "How long does the audit take?",
    a: "Under ten minutes for the typical 1,000-subscriber Stripe account. We email a link as soon as the PDF is ready.",
  },
  {
    q: "What does $29/mo get me on top of the free audit?",
    a: "Continuous monitoring: hourly delta scans for new findings, nightly full reconcile, Slack + email digests, dashboard with ack/dismiss, and a 14-day free trial.",
  },
];

export default function Home(): React.ReactNode {
  return (
    <div className="flex flex-1 flex-col bg-white text-slate-900">
      {/* ─── Top nav ─── */}
      <header className="border-b border-slate-200">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-4">
          <span
            className="font-semibold tracking-tight"
            style={{ color: BRAND_COLOR }}
          >
            stripetruth.app
          </span>
          <a
            href="#audit"
            className="text-sm font-medium text-slate-700 underline-offset-4 hover:underline"
          >
            Run a free audit
          </a>
        </div>
      </header>

      {/* ─── Hero ─── */}
      <section className="mx-auto w-full max-w-5xl px-6 py-20">
        <p
          className="mb-3 text-xs font-semibold uppercase tracking-widest"
          style={{ color: BRAND_COLOR }}
        >
          Datadog for Stripe — pre-churn integration-boundary observability
        </p>
        <h1 className="text-balance text-5xl font-semibold leading-tight tracking-tight md:text-6xl">
          Stripe says you got paid.
          <br />
          Your app says they&rsquo;re locked out.
          <br />
          <span style={{ color: BRAND_COLOR }}>We find the gap.</span>
        </h1>
        <p className="mt-6 max-w-2xl text-lg text-slate-600">
          The free <strong>Stripe Leak Audit</strong> compares the last 90 days
          of your Stripe data against your own application database and emails
          you a branded PDF of every silent failure, ghost customer, plan
          mismatch, and dunning miss it found — typically in under 10 minutes.
        </p>
        <div className="mt-8 flex flex-col items-start gap-3 sm:flex-row sm:items-center">
          <Button
            render={<a href="#audit" />}
            size="lg"
            style={{ backgroundColor: BRAND_COLOR }}
            className="text-white hover:opacity-90"
          >
            Paste your Stripe read-only key → branded PDF in under 10 minutes
          </Button>
          <span className="text-sm text-slate-500">
            $29/mo continuous monitor after the free audit. 14-day trial.
          </span>
        </div>
      </section>

      {/* ─── Proof block (4 dollar anchors) ─── */}
      <section className="border-y border-slate-200 bg-slate-50">
        <div className="mx-auto grid max-w-5xl grid-cols-1 gap-px bg-slate-200 sm:grid-cols-2 lg:grid-cols-4">
          {ANCHORS.map((a) => (
            <div key={a.headline} className="bg-slate-50 p-6">
              <p
                className="text-2xl font-semibold tracking-tight"
                style={{ color: BRAND_COLOR }}
              >
                {a.headline}
              </p>
              <p className="mt-2 text-sm text-slate-600">{a.sub}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ─── Audit form ─── */}
      <section id="audit" className="mx-auto w-full max-w-2xl px-6 py-20">
        <h2 className="text-3xl font-semibold tracking-tight">
          Get your free audit
        </h2>
        <p className="mt-3 text-slate-600">
          Paste a Stripe restricted key with read-only scopes and (optionally)
          upload a CSV of your application&rsquo;s subscription state. We&rsquo;ll
          email you a PDF when the scan is done.
        </p>

        <form
          action="/api/audit"
          method="post"
          encType="multipart/form-data"
          className="mt-8 space-y-5"
        >
          <div className="space-y-2">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              name="email"
              type="email"
              required
              autoComplete="email"
              placeholder="founder@yourcompany.com"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="stripeKey">
              Stripe restricted key (read-only scopes)
            </Label>
            <Input
              id="stripeKey"
              name="stripeKey"
              type="password"
              required
              pattern="^rk_(live|test)_.+"
              placeholder="rk_live_…"
            />
            <p className="text-xs text-slate-500">
              Required scopes (all read): customers, subscriptions, invoices,
              charges, events, webhook_endpoints, prices, products. We
              reject any key that includes a write scope.
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="csv">App-DB CSV (optional)</Label>
            <Input
              id="csv"
              name="csv"
              type="file"
              accept=".csv,text/csv"
            />
            <p className="text-xs text-slate-500">
              Columns:{" "}
              <code className="rounded bg-slate-100 px-1 font-mono text-xs">
                external_customer_id, email, plan_code, status,
                current_period_end, created_at
              </code>
              . Without it we still surface webhook delivery and silent-fail
              findings.
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="source">How did you find us? (optional)</Label>
            <Input
              id="source"
              name="source"
              type="text"
              placeholder="e.g. r/stripe, Hacker News, a friend"
            />
          </div>

          <Button
            type="submit"
            size="lg"
            style={{ backgroundColor: BRAND_COLOR }}
            className="w-full text-white hover:opacity-90"
          >
            Run my free Stripe Leak Audit
          </Button>
          <p className="text-xs text-slate-500">
            We never see card data. The key never leaves our worker
            unencrypted. You can delete the workspace from your dashboard at
            any time (7-day hard purge).
          </p>
        </form>
      </section>

      {/* ─── FAQ ─── */}
      <section className="bg-slate-50 py-20">
        <div className="mx-auto max-w-3xl px-6">
          <h2 className="text-3xl font-semibold tracking-tight">FAQ</h2>
          <dl className="mt-8 space-y-8">
            {FAQ.map((item) => (
              <div key={item.q}>
                <dt className="font-semibold text-slate-900">{item.q}</dt>
                <dd className="mt-1 text-slate-600">{item.a}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      {/* ─── Footer (methodology + legal) ─── */}
      <footer className="border-t border-slate-200 bg-white py-10 text-sm text-slate-500">
        <div className="mx-auto flex max-w-5xl flex-col gap-4 px-6 md:flex-row md:items-center md:justify-between">
          <div>
            <p>
              <strong className="text-slate-700">Methodology.</strong>{" "}
              Dollar-impact figures are directional estimates derived from
              public Stripe API fields and your CSV. We never claim hard
              precision. Severity rubric in the PDF.
            </p>
          </div>
          <div className="flex gap-6">
            <a href="/privacy" className="hover:underline">
              Privacy
            </a>
            <a href="/terms" className="hover:underline">
              Terms
            </a>
            <a href="/api/healthz" className="hover:underline">
              Status
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
