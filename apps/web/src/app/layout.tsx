import type { ReactNode } from "react";
import type { Metadata, Viewport } from "next";
import { Dela_Gothic_One, Schibsted_Grotesk } from "next/font/google";
import "./globals.css";
import "./(site)/toy.css";
import { Providers } from "@/components/Providers";
import { SIGNED_IN_KEY } from "@/lib/signedInKey";
import { requestLocale, serverConfig } from "@/lib/server";

const display = Dela_Gothic_One({
  weight: "400",
  subsets: ["latin", "latin-ext"],
  variable: "--font-display",
  display: "swap",
});

const body = Schibsted_Grotesk({
  subsets: ["latin", "latin-ext"],
  variable: "--font-body",
  display: "swap",
});

const SIGNED_IN_SCRIPT = `try{if(localStorage.getItem("${SIGNED_IN_KEY}"))document.documentElement.classList.add("${SIGNED_IN_KEY}")}catch(e){}`;

const siteUrl = "https://yapbuddy.com";
const title = "YapBuddy";
const description =
  "Talk out loud to an AI voice buddy in your browser, on a pocket-sized M5StickS3 or a Waveshare AMOLED. Hosted for you, or self-hosted on your own server.";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: title,
    template: "%s · YapBuddy",
  },
  description,
  applicationName: "YapBuddy",
  authors: [{ name: "YapBuddy" }],
  creator: "YapBuddy",
  keywords: ["YapBuddy", "AI buddy", "M5Stick", "Waveshare AMOLED", "voice companion", "pocket AI"],
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "16x16 32x32 48x48" },
      { url: "/icon.svg", type: "image/svg+xml", sizes: "any" },
    ],
  },
  manifest: "/site.webmanifest",
  openGraph: {
    type: "website",
    siteName: "YapBuddy",
    title,
    description,
  },
  twitter: {
    card: "summary_large_image",
    title,
    description,
  },
  robots: {
    index: true,
    follow: true,
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f6f1e6" },
    { media: "(prefers-color-scheme: dark)", color: "#f6f1e6" },
  ],
  colorScheme: "light",
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const [locale, config] = await Promise.all([requestLocale(), serverConfig()]);
  return (
    <html lang={locale} className={`${display.variable} ${body.variable}`} suppressHydrationWarning>
      <body className="site-toy">
        {/* Apply the last known signed-in state to the header before first paint. */}
        <script dangerouslySetInnerHTML={{ __html: SIGNED_IN_SCRIPT }} />
        <Providers locale={locale} config={config}>
          {children}
        </Providers>
      </body>
    </html>
  );
}
