// src/app/signin/actions.ts
//
// Server Actions for /signin (email OTP). These own the cookie + redirect;
// the OTP security logic lives in src/lib/auth/otp-service.ts. Matches the
// form-submit convention used by /upgrade + /account.
//
// Both actions wrap the fallible call in try/catch and resolve the redirect
// OUTSIDE the try (so redirect()'s NEXT_REDIRECT isn't swallowed): a DB/pooler
// hiccup degrades to the generic code step, never Next's default error page.

"use server";

import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { getClientIp } from "@/lib/http/client-ip";
import { setSessionCookie } from "@/lib/auth/session";
import { sanitizeNext } from "@/lib/auth/safe-next";
import { emailSchema } from "@/lib/validation/patterns";
import { requestOtp, verifyOtp } from "@/lib/auth/otp-service";
import { loggerSafe } from "@/lib/log/safe";
import { describeError } from "@/lib/errors/describe";
import type { UserId } from "@/lib/types/brand";

// Normalize for the reflected querystring + the service; invalid → "" (the
// page re-validates and the service treats "" as a generic no-op).
function normalizeEmail(raw: FormDataEntryValue | null): string {
  const parsed = emailSchema.safeParse(String(raw ?? ""));
  return parsed.success ? parsed.data : "";
}

export async function requestOtpAction(formData: FormData): Promise<void> {
  const email = normalizeEmail(formData.get("email"));
  const next = sanitizeNext(String(formData.get("next") ?? ""));
  const ip = getClientIp({ headers: await headers() });

  // Always advance to the code step — whether the email exists, was throttled,
  // or the request errored. No enumeration, no throttle disclosure.
  try {
    await requestOtp({ email, ip });
  } catch (err) {
    console.warn("[signin] requestOtp threw", loggerSafe({ error: describeError(err) }));
  }

  const params = new URLSearchParams({ step: "code", email, next });
  redirect(`/signin?${params.toString()}`);
}

export async function verifyOtpAction(formData: FormData): Promise<void> {
  const email = normalizeEmail(formData.get("email"));
  const code = String(formData.get("code") ?? "");
  const next = sanitizeNext(String(formData.get("next") ?? ""));
  const ip = getClientIp({ headers: await headers() });

  let okUserId: UserId | null = null;
  let errorKind = "otp_invalid";
  try {
    const result = await verifyOtp({ email, code, ip });
    if (result.kind === "ok") {
      okUserId = result.userId;
    } else if (result.kind === "rate_limited") {
      // Map throttling to the generic "request a fresh code" path — no disclosure.
      errorKind = "otp_locked";
    } else {
      errorKind = `otp_${result.kind}`;
    }
  } catch (err) {
    console.warn("[signin] verifyOtp threw", loggerSafe({ error: describeError(err) }));
    errorKind = "otp_invalid";
  }

  if (okUserId) {
    await setSessionCookie(okUserId);
    redirect(next);
  }

  const params = new URLSearchParams({ step: "code", email, next, error: errorKind });
  redirect(`/signin?${params.toString()}`);
}
