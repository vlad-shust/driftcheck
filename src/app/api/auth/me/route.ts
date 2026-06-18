// src/app/api/auth/me/route.ts — minimal session probe for client islands on
// statically-rendered pages (the homepage). Returns only the signed-in user's
// own email (or null), gated by their own session cookie, so the marketing
// pages can stay edge-cached while auth-aware bits (nav link, monitor-trial
// email prefill) hydrate client-side. Never cached.

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/identity";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  const user = await getCurrentUser();
  return NextResponse.json(
    { email: user?.email ?? null },
    { headers: { "cache-control": "no-store" } },
  );
}
