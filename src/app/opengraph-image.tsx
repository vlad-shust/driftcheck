// src/app/opengraph-image.tsx — dynamic 1200×630 social card, generated with
// next/og. Purely typographic per DESIGN.md (warm paper, hairline frame, Source
// Serif 4 display, Geist Mono captions — "no illustration, no icon-in-circle").
// Applies site-wide (root segment) so every share renders this card. The brand
// fonts load from a CDN with a graceful fallback to next/og's default font.

import { ImageResponse } from "next/og";
import {
  BRAND_NAME,
  BRAND_TAGLINE,
  CANONICAL_URL,
  DETECTOR_COUNT,
} from "@/lib/brand";
import { BRAND_MARK_DATA_URI } from "@/lib/brand-mark";

export const alt = `${BRAND_NAME} — ${BRAND_TAGLINE}`;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

// DESIGN.md light palette.
const PAPER = "#FAF8F3";
const INK = "#0E0E0F";
const MUTED = "#6B6660";
const HAIRLINE = "#D4CFC5";
const ACCENT = "#3D3D85";

const SERIF = "https://cdn.jsdelivr.net/npm/@fontsource/source-serif-4@5/files";
const MONO = "https://cdn.jsdelivr.net/npm/@fontsource/geist-mono@5/files";

async function loadFont(url: string): Promise<ArrayBuffer | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return await res.arrayBuffer();
  } catch {
    return null;
  }
}

export default async function OpengraphImage(): Promise<ImageResponse> {
  const [serif, serifItalic, serifBold, mono] = await Promise.all([
    loadFont(`${SERIF}/source-serif-4-latin-400-normal.woff`),
    loadFont(`${SERIF}/source-serif-4-latin-400-italic.woff`),
    loadFont(`${SERIF}/source-serif-4-latin-600-normal.woff`),
    loadFont(`${MONO}/geist-mono-latin-500-normal.woff`),
  ]);

  const fonts: {
    name: string;
    data: ArrayBuffer;
    weight: 400 | 500 | 600;
    style: "normal" | "italic";
  }[] = [];
  if (serif) fonts.push({ name: "Source Serif 4", data: serif, weight: 400, style: "normal" });
  if (serifItalic)
    fonts.push({ name: "Source Serif 4", data: serifItalic, weight: 400, style: "italic" });
  if (serifBold)
    fonts.push({ name: "Source Serif 4", data: serifBold, weight: 600, style: "normal" });
  if (mono) fonts.push({ name: "Geist Mono", data: mono, weight: 500, style: "normal" });

  const serifFamily = '"Source Serif 4", serif';
  const monoFamily = '"Geist Mono", monospace';

  const hostname = new URL(CANONICAL_URL).hostname.replace(/^www\./, "");

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          backgroundColor: PAPER,
          padding: 60,
          fontFamily: serifFamily,
        }}
      >
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            flex: 1,
            justifyContent: "space-between",
            border: `1px solid ${HAIRLINE}`,
            padding: "52px 60px",
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            <span
              style={{
                fontFamily: monoFamily,
                fontSize: 22,
                letterSpacing: 4,
                textTransform: "uppercase",
                color: MUTED,
              }}
            >
              Deep Stripe Audit
            </span>
            <span style={{ fontFamily: monoFamily, fontSize: 22, color: ACCENT }}>
              {DETECTOR_COUNT} detectors
            </span>
          </div>

          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ fontSize: 76, lineHeight: 1.05, color: INK, fontWeight: 400 }}>
              Your Stripe is losing money
            </div>
            <div
              style={{
                fontSize: 76,
                lineHeight: 1.1,
                color: ACCENT,
                fontStyle: "italic",
                fontWeight: 400,
              }}
            >
              you just can’t see.
            </div>
            <div
              style={{
                marginTop: 30,
                fontSize: 27,
                lineHeight: 1.4,
                color: MUTED,
                maxWidth: 920,
              }}
            >
              Read-only reconciliation between Stripe and your database — we detect,
              you decide.
            </div>
          </div>

          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "flex-end",
              borderTop: `1px solid ${HAIRLINE}`,
              paddingTop: 26,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
              <img src={BRAND_MARK_DATA_URI} width={44} height={44} alt="" />
              <span style={{ fontSize: 32, fontWeight: 600, color: INK }}>
                {BRAND_NAME}
              </span>
            </div>
            <span style={{ fontFamily: monoFamily, fontSize: 23, color: MUTED }}>
              {hostname}
            </span>
          </div>
        </div>
      </div>
    ),
    { ...size, fonts },
  );
}
