import type { Metadata } from "next";
import localFont from "next/font/local";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import "./globals.css";
import { Providers } from "./providers";
import { ThemeScript } from "@/components/theme/ThemeScript";
import { SITE_URL } from "@/utils/siteUrl";

const bricolage = localFont({
  src: "./fonts/bricolage.woff2",
  variable: "--font-bricolage",
  weight: "200 800",
  style: "normal",
  display: "swap",
  declarations: [{ prop: "font-stretch", value: "75% 100%" }],
});

const dmSans = localFont({
  src: "./fonts/dm-sans.woff2",
  variable: "--font-dm-sans",
  weight: "100 1000",
  style: "normal",
  display: "swap",
});

// Every page names itself: Next's route announcer reads document.title to
// screen readers on each client-side navigation.
//
// Next fills each page's Open Graph and Twitter title and description from the
// page's own, and the image from opengraph-image.png. A page that exports its
// own `openGraph` replaces this one entirely, so prefer title and description.
export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: "Fantasy Reel", template: "%s | Fantasy Reel" },
  description:
    "Draft upcoming movies with friends. Critic scores become fantasy points. Free, no ads, no subscription.",
  openGraph: { type: "website", siteName: "Fantasy Reel", url: "./" },
  twitter: { card: "summary_large_image" },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${bricolage.variable} ${dmSans.variable}`} suppressHydrationWarning>
      <head>
        <ThemeScript />
      </head>
      <body className="antialiased">
        {/* Every page renders <main id="main-content" tabIndex={-1}>. */}
        <a href="#main-content" className="skip-link">Skip to main content</a>
        <Providers>{children}</Providers>
        <Analytics />
        <SpeedInsights />
      </body>
    </html>
  );
}
