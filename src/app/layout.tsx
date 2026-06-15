import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Source_Serif_4 } from "next/font/google";
import { Analytics } from "@vercel/analytics/next";
import {
  BRAND_DESCRIPTION,
  BRAND_NAME,
  BRAND_TAGLINE,
  CANONICAL_URL,
} from "@/lib/brand";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const sourceSerif = Source_Serif_4({
  variable: "--font-serif",
  subsets: ["latin"],
  axes: ["opsz"],
  display: "swap",
});

const SITE_TITLE = `${BRAND_NAME} - Reliable ${BRAND_TAGLINE}`;

export const metadata: Metadata = {
  metadataBase: new URL(CANONICAL_URL),
  // Plain string acts as the default title for routes without their own; child
  // pages set absolute titles ("Privacy — Driftcheck"), so no `template` is used
  // (a template would double the brand suffix on those existing titles).
  title: SITE_TITLE,
  description: BRAND_DESCRIPTION,
  applicationName: BRAND_NAME,
  openGraph: {
    type: "website",
    siteName: BRAND_NAME,
    url: CANONICAL_URL,
    title: SITE_TITLE,
    description: BRAND_DESCRIPTION,
    locale: "en_US",
  },
  twitter: {
    card: "summary_large_image",
    title: SITE_TITLE,
    description: BRAND_DESCRIPTION,
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
      "max-video-preview": -1,
    },
  },
  // DNS-TXT (domain-property) verification is the recommended path and needs no
  // tag. This env-gated meta is only a fallback for URL-prefix verification.
  verification: process.env["GOOGLE_SITE_VERIFICATION"]
    ? { google: process.env["GOOGLE_SITE_VERIFICATION"] }
    : undefined,
};

// `viewportFit: cover` lets the page paint edge-to-edge on notched phones; the
// safe-area-inset padding in globals.css keeps content clear of the notch /
// home indicator. themeColor paints the browser chrome the warm paper bg
// (#FAF8F3) — the brand default, which the app uses even under OS dark.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#FAF8F3",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      data-theme="light"
      className={`${geistSans.variable} ${geistMono.variable} ${sourceSerif.variable} h-full antialiased`}
    >
      <head>
        {/* Light is the default. Only override to dark if the user explicitly
            picked dark via ThemeToggle (saved to localStorage). OS
            preference is intentionally ignored — brand chooses light. Runs
            pre-paint to avoid a flash. */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              "(function(){try{var s=localStorage.getItem('driftcheck-theme');if(s==='dark'){document.documentElement.setAttribute('data-theme','dark');}}catch(e){}})();",
          }}
        />
      </head>
      <body className="min-h-full flex flex-col">
        {children}
        <Analytics />
      </body>
    </html>
  );
}
