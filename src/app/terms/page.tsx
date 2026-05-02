// src/app/terms/page.tsx — minimal terms of service.

import { BRAND_NAME, BRAND_DOMAIN } from "@/lib/brand";

const BRAND_COLOR = "#1E3A8A";
const HELLO_EMAIL = `hello@${BRAND_DOMAIN}`;

export const metadata = {
  title: `Terms — ${BRAND_NAME}`,
};

export default function Terms(): React.ReactNode {
  return (
    <div className="flex flex-1 flex-col bg-white text-slate-900">
      <header className="border-b border-slate-200">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-6 py-4">
          <a
            href="/"
            className="font-semibold tracking-tight"
            style={{ color: BRAND_COLOR }}
          >
            {BRAND_NAME}
          </a>
          <a
            href="/"
            className="text-sm text-slate-600 underline-offset-4 hover:underline"
          >
            Run a free audit
          </a>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl px-6 py-16">
        <h1 className="text-4xl font-semibold tracking-tight">Terms</h1>
        <p className="mt-2 text-sm text-slate-500">
          Last updated 2026-05-02.
        </p>

        <section className="prose prose-slate mt-8 max-w-none text-slate-700">
          <h2 className="mt-8 text-xl font-semibold text-slate-900">
            What we provide
          </h2>
          <p className="mt-3">
            {BRAND_NAME} reads your Stripe data via a restricted, read-only
            key you supply, optionally cross-references it with your own
            application-DB CSV, and produces a report (the &ldquo;Stripe Leak
            Audit&rdquo;) of webhook delivery failures, subscription state
            mismatches, and related drift. The free audit is one-shot. The
            paid monitor ($29/mo or $290/yr) re-runs it on a schedule and
            sends digests.
          </p>

          <h2 className="mt-8 text-xl font-semibold text-slate-900">
            What you agree
          </h2>
          <ul className="mt-3 list-disc space-y-2 pl-6">
            <li>
              You have authority to run an audit against the Stripe account
              the key belongs to.
            </li>
            <li>
              You won&rsquo;t use {BRAND_NAME} to attempt to compromise,
              fingerprint, or attack any third party&rsquo;s Stripe account.
            </li>
            <li>
              You&rsquo;ll keep your billing email and your Stripe key
              current. If the key is rotated or revoked, scheduled audits
              will fail until you supply a fresh one.
            </li>
          </ul>

          <h2 className="mt-8 text-xl font-semibold text-slate-900">
            Methodology and accuracy
          </h2>
          <p className="mt-3">
            Dollar-impact figures in our reports are{" "}
            <strong>directional estimates</strong>. They&rsquo;re derived from
            public Stripe API fields plus your CSV using the heuristics
            documented in each PDF. We never claim hard precision and you
            shouldn&rsquo;t treat the numbers as accounting-grade.
          </p>

          <h2 className="mt-8 text-xl font-semibold text-slate-900">
            Cancellation
          </h2>
          <p className="mt-3">
            You can cancel the paid monitor any time from the Customer
            Portal link in your dashboard. Cancellation takes effect at the
            end of the current period.
          </p>

          <h2 className="mt-8 text-xl font-semibold text-slate-900">
            Liability
          </h2>
          <p className="mt-3">
            We&rsquo;re a small team. We provide {BRAND_NAME} on an
            &ldquo;as-is&rdquo; basis and our liability is capped at the
            amount you&rsquo;ve paid us in the prior twelve months (which is
            $0 for free-audit users). Specifically, we&rsquo;re not liable for
            financial loss caused by acting on, or not acting on, a finding
            in our reports — they&rsquo;re a starting point for investigation,
            not a substitute for your own due diligence.
          </p>

          <h2 className="mt-8 text-xl font-semibold text-slate-900">
            Contact
          </h2>
          <p className="mt-3">
            Questions:{" "}
            <a
              href={`mailto:${HELLO_EMAIL}`}
              className="text-slate-900 underline"
            >
              {HELLO_EMAIL}
            </a>
            .
          </p>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white py-10 text-sm text-slate-500">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-4 px-6">
          <a href="/" className="hover:underline">
            ← Back to {BRAND_NAME}
          </a>
          <div className="flex gap-6">
            <a href="/privacy" className="hover:underline">
              Privacy
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
