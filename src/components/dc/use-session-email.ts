"use client";

// Client hook for the signed-in user's email, fetched from /api/auth/me. Lets
// auth-aware bits hydrate on statically-rendered marketing pages without
// forcing the page into dynamic rendering. The request is memoized at module
// scope so multiple consumers (nav link, audit modal) share one round-trip.
//
// Returns `undefined` while loading, `null` when logged out, the email when
// signed in. Treat `undefined` like logged-out for the first paint so the
// client's initial render matches the static SSR markup (no hydration drift).

import { useEffect, useState } from "react";

let cached: Promise<string | null> | null = null;

function loadSessionEmail(): Promise<string | null> {
  if (!cached) {
    cached = fetch("/api/auth/me", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { email?: string | null } | null) => d?.email ?? null)
      .catch(() => null);
  }
  return cached;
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
