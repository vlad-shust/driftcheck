"use client";

// Client hook for the signed-in user's email, fetched from /api/auth/me. Lets
// auth-aware bits hydrate on statically-rendered marketing pages without
// forcing the page into dynamic rendering.
//
// Dedup is in-flight ONLY: concurrent consumers mounting in the same render
// (nav link, monitor CTA, modal) share one request, but nothing is cached
// across navigations. A module-scoped result cache would go stale after a
// soft-navigation sign-out/sign-in (App Router server-action redirects are
// client-side navs that preserve module state), leaving a signed-out user
// looking at an "Account" link. `inflight` clears on settle, so every fresh
// mount after a navigation refetches.
//
// Returns `undefined` while loading, `null` when logged out, the email when
// signed in. Treat `undefined` like logged-out for the first paint so the
// client's initial render matches the static SSR markup (no hydration drift).

import { useEffect, useState } from "react";

let inflight: Promise<string | null> | null = null;

function loadSessionEmail(): Promise<string | null> {
  if (!inflight) {
    inflight = fetch("/api/auth/me", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { email?: string | null } | null) => d?.email ?? null)
      .catch(() => null)
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

export function useSessionEmail(): string | null | undefined {
  const [email, setEmail] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    loadSessionEmail().then((e) => {
      if (alive) setEmail(e);
    });
    return () => {
      alive = false;
    };
  }, []);
  return email;
}
