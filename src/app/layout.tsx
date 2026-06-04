import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Source_Serif_4 } from "next/font/google";
import { Analytics } from "@vercel/analytics/next";
import { BRAND_NAME } from "@/lib/brand";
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

export const metadata: Metadata = {
  title: BRAND_NAME,
  description:
    "Read-only, continuous reconciliation between Stripe and your app database. The Stripe Leak Audit emails a PDF of every silent failure, ghost customer, plan mismatch, and dunning miss across the last 90 days of activity and every active subscription. We detect — you decide.",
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
