// src/app/terms/page.tsx — minimal terms of service.

import Link from "next/link";
import { BRAND_NAME, BRAND_DOMAIN } from "@/lib/brand";
import { pageMetadata } from "@/lib/seo/page-metadata";

const BRAND_COLOR = "#3D3D85";
const HELLO_EMAIL = `hello@${BRAND_DOMAIN}`;

export const metadata = pageMetadata({
  title: `Terms - ${BRAND_NAME}`,
  description: `${BRAND_NAME} terms of service: subscription, free trial, cancellation, and liability terms for the Stripe drift monitor and one-time audits.`,
  path: "/terms",
});

export default function Terms(): React.ReactNode {
  return (
    <div className="dc-page flex flex-1 flex-col">
      <header style={{ borderBottom: "1px solid var(--dc-hairline)" }}>
        <div className="mx-auto flex max-w-3xl items-center justify-between px-6 py-4">
          <Link
            href="/"
            className="font-semibold tracking-tight"
            style={{ color: BRAND_COLOR }}
          >
            {BRAND_NAME}
          </Link>
          <Link
            href="/"
            className="text-sm underline-offset-4 hover:underline"
            style={{ color: "var(--dc-muted)" }}
          >
            Start your audit
          </Link>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl px-6 py-16">
        <h1 className="text-4xl font-semibold tracking-tight" style={{ fontFamily: "var(--dc-serif)" }}>Terms</h1>
        <p className="mt-2 text-sm" style={{ color: "var(--dc-muted)" }}>
          Last updated 2026-05-02.
        </p>

        <section className="mt-8 max-w-none" style={{ color: "var(--dc-muted)" }}>
          <h2 className="mt-8 text-xl font-semibold" style={{ color: "var(--dc-text)", fontFamily: "var(--dc-serif)" }}>
            What we provide
          </h2>
          <p className="mt-3">
            {BRAND_NAME}{" "}reads your Stripe data via a restricted, read-only
            key you supply, optionally cross-references it with your own
            application-DB CSV, and produces a report (the &ldquo;Stripe Leak
            Audit&rdquo;) of webhook delivery failures, subscription state
            mismatches, and related drift. The one-time audit is, by default,
            a single run. The paid monitor ($29/mo or $290/yr) re-runs it on a
            schedule and sends digests.
          </p>

          <h2 className="mt-8 text-xl font-semibold" style={{ color: "var(--dc-text)", fontFamily: "var(--dc-serif)" }}>
            What you agree
          </h2>
          <ul className="mt-3 list-disc space-y-2 pl-6">
            <li>
              You have authority to run an audit against the Stripe account
              the key belongs to.
            </li>
            <li>
              You won&rsquo;t use {BRAND_NAME}{" "}to attempt to compromise,
              fingerprint, or attack any third party&rsquo;s Stripe account.
            </li>
            <li>
              You&rsquo;ll keep your billing email and your Stripe key
              current. If the key is rotated or revoked, scheduled audits
              will fail until you supply a fresh one.
            </li>
          </ul>

          <h2 className="mt-8 text-xl font-semibold" style={{ color: "var(--dc-text)", fontFamily: "var(--dc-serif)" }}>
            Methodology and accuracy
          </h2>
          <p className="mt-3">
            Dollar-impact figures in our reports are{" "}
            <strong>directional estimates</strong>. They&rsquo;re derived from
            public Stripe API fields plus your CSV using the heuristics
            documented in each PDF. We never claim hard precision and you
            shouldn&rsquo;t treat the numbers as accounting-grade.
          </p>

          <h2 className="mt-8 text-xl font-semibold" style={{ color: "var(--dc-text)", fontFamily: "var(--dc-serif)" }}>
            Cancellation
          </h2>
          <p className="mt-3">
            You can cancel the paid monitor any time from the Customer
            Portal link in your dashboard. Cancellation takes effect at the
            end of the current period.
          </p>

          <h2 className="mt-8 text-xl font-semibold" style={{ color: "var(--dc-text)", fontFamily: "var(--dc-serif)" }}>
            Liability
          </h2>
          <p className="mt-3">
            We&rsquo;re a small team. We provide {BRAND_NAME}{" "}on an
            &ldquo;as-is&rdquo; basis and our liability is capped at the
            amount you&rsquo;ve paid us in the prior twelve months.
            Specifically, we&rsquo;re not liable for
            financial loss caused by acting on, or not acting on, a finding
            in our reports — they&rsquo;re a starting point for investigation,
            not a substitute for your own due diligence.
          </p>

          <h2 className="mt-8 text-xl font-semibold" style={{ color: "var(--dc-text)", fontFamily: "var(--dc-serif)" }}>
            Contact
          </h2>
          <p className="mt-3">
            Questions:{" "}
            <a
              href={`mailto:${HELLO_EMAIL}`}
              className="underline" style={{ color: "var(--dc-text)" }}
            >
              {HELLO_EMAIL}
            </a>
            .
          </p>
        </section>
      </main>

      <footer style={{ borderTop: "1px solid var(--dc-hairline)", color: "var(--dc-muted)" }} className="py-10 text-sm">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-4 px-6">
          <Link href="/" className="hover:underline">
            Back to {BRAND_NAME}
          </Link>
          <div className="flex gap-6">
            <Link href="/privacy" className="hover:underline">
              Privacy
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
