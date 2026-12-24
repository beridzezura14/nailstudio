import type { Metadata } from "next";
import { Outfit } from "next/font/google";
import localFont from "next/font/local";
import { LanguageProvider } from "./components/Language";
import { requestLocale, siteConfig } from "@/lib/seo";
import ScrollToTop from "./components/ScrollToTop";
import ToastHost from "./components/ToastHost";
import "./globals.css";

const outfit = Outfit({
  subsets: ["latin"],
  variable: "--font-outfit",
  display: "swap",
});

const capsFont = localFont({
  src: "../public/Fonts/caps.woff2",
  variable: "--font-caps",
});

export const metadata: Metadata = {
  metadataBase: new URL(siteConfig.url),
  icons: {
    icon: [
      { url: "/logo/favicon.ico", sizes: "16x16 32x32 48x48", type: "image/x-icon" },
      { url: "/logo/icon.png", sizes: "512x512", type: "image/png" },
    ],
    shortcut: "/logo/favicon.ico",
    apple: "/logo/icon.png",
  },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const initial = await requestLocale();
  return (
    <html lang={initial} className={`${capsFont.variable} ${outfit.variable}`}>
      <body>
        <LanguageProvider initial={initial}>
          <ScrollToTop />
          {children}
          <ToastHost />
        </LanguageProvider>
      </body>
    </html>
  );
}
