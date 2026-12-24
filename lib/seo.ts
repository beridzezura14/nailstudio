import type { Metadata } from "next";
import { headers } from "next/headers";
import { localizedPath, pageCopy, type Locale } from "./locale";
import ka from "@/messages/ka.json";
import en from "@/messages/en.json";

export const siteConfig = { url: process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000" };

export function absoluteUrl(path = "/") {
  return new URL(path, siteConfig.url).toString();
}

export async function requestLocale(): Promise<Locale> {
  return (await headers()).get("x-studio-locale") === "en" ? "en" : "ka";
}

export function alternates(path: string) {
  return { ka: absoluteUrl(path), en: absoluteUrl(localizedPath(path, "en")), "x-default": absoluteUrl(path) };
}

export async function pageMetadata(path: string): Promise<Metadata> {
  const locale = await requestLocale();
  const m = locale === "en" ? en : ka;
  const { title, description } = pageCopy(path, m);
  if (path.startsWith("/admin")) return { title, robots: { index: false, follow: false } };
  const languages = alternates(path);
  const canonical = languages[locale];
  const images = [absoluteUrl("/logo/icon.png")];
  return {
    title, description, applicationName: m.nailStudio, keywords: m.keywords,
    alternates: { canonical, languages },
    openGraph: { title, description, images, url: canonical, siteName: m.nailStudio,
      locale: locale === "en" ? "en_GB" : "ka_GE", type: "website" },
    twitter: { card: "summary_large_image", title, description, images },
    robots: { index: true, follow: true, googleBot: {
      "max-image-preview": "large", "max-snippet": -1, "max-video-preview": -1,
    } },
  };
}
