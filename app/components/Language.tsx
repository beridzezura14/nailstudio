"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import NextLink from "next/link";
import { usePathname } from "next/navigation";
import { NextIntlClientProvider, useLocale, useTranslations } from "next-intl";
import { basePath, localizedPath, pageCopy, type Locale } from "@/lib/locale";
import ka from "@/messages/ka.json";
import en from "@/messages/en.json";

const ChangeLanguage = createContext<(locale: Locale) => void>(() => {});

export function LanguageProvider({ initial, children }: { initial: Locale; children: React.ReactNode }) {
  const pathname = usePathname();
  const [preference, setPreference] = useState(initial);
  const locale = pathname.startsWith("/admin") ? preference
    : basePath(pathname) === pathname ? "ka" : "en";
  const messages = locale === "en" ? en : ka;

  function change(next: Locale) {
    document.cookie = `studio_locale=${next}; Path=/; Max-Age=31536000; SameSite=Lax`;
    const { pathname, search, hash } = window.location;
    const path = localizedPath(basePath(pathname), next);
    // Keep the mounted booking form and subscription queues intact.
    if (path !== pathname) window.history.replaceState(null, "", path + search + hash);
    setPreference(next);
  }

  useEffect(() => {
    const path = basePath(pathname);
    document.documentElement.lang = locale;
    if (!["/", "/about", "/gallery", "/admin", "/admin/login"].includes(path)) return;
    const { title, description } = pageCopy(path, messages);
    document.title = title;
    if (path.startsWith("/admin")) return;

    // Native history changes keep the form mounted, so Next does not replace the head.
    const alternate = document.querySelector<HTMLLinkElement>(`link[hreflang="${locale}"]`);
    const canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (alternate && canonical && canonical.href !== alternate.href) canonical.href = alternate.href;
    const metadata: Record<string, string> = {
      description, keywords: messages.keywords, "application-name": messages.nailStudio,
      "og:locale": locale === "en" ? "en_GB" : "ka_GE", "og:site_name": messages.nailStudio,
      "og:title": title, "twitter:title": title, "og:description": description, "twitter:description": description,
    };
    if (canonical) metadata["og:url"] = canonical.getAttribute("href") || canonical.href;
    for (const [key, value] of Object.entries(metadata)) {
      const meta = document.querySelector<HTMLMetaElement>(`meta[name="${key}"],meta[property="${key}"]`);
      if (meta && meta.content !== value) meta.content = value;
    }
  }, [locale, messages, pathname]);

  return (
    <ChangeLanguage.Provider value={change}>
      <NextIntlClientProvider locale={locale} messages={messages} timeZone="Asia/Tbilisi">
        {children}
      </NextIntlClientProvider>
    </ChangeLanguage.Provider>
  );
}

export function Link({ href, ...props }: React.ComponentProps<typeof NextLink>) {
  const locale = useLocale();
  return <NextLink {...props} href={typeof href === "string" ? localizedPath(href, locale) : href} />;
}

export function LanguageSwitcher() {
  const locale = useLocale();
  const t = useTranslations();
  const change = useContext(ChangeLanguage);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  return (
    <div ref={root} className="relative z-30 flex shrink-0 items-center text-[#586256]"
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          event.stopPropagation();
          setOpen(false);
          trigger.current?.focus();
        }
      }}>
      <button type="button" ref={trigger} aria-expanded={open} aria-label={t("language") + " · " + locale.toUpperCase()}
        onClick={() => setOpen(!open)}
        className="flex min-h-10 items-center gap-1 px-1 text-[11px] font-black transition-colors hover:text-[#151716] sm:px-2">
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
          <circle cx="12" cy="12" r="10"/><ellipse cx="12" cy="12" rx="4.5" ry="10"/><path d="M2 12h20"/>
        </svg>
        {locale.toUpperCase()}
        <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" className={`transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`}>
          <path d="m2 4 4 4 4-4" stroke="currentColor" strokeWidth="1.5" fill="none"/>
        </svg>
      </button>
      {open && (
        <div className="absolute top-full right-0 w-32 border border-[#dfe6d8] bg-white p-1 shadow-lg transition duration-150 motion-reduce:transition-none starting:-translate-y-1 starting:opacity-0">
          {(["ka", "en"] as const).map((code) => (
            <button type="button" key={code} lang={code} aria-pressed={locale === code}
              className="flex min-h-10 w-full items-center justify-between px-2 text-xs font-bold hover:bg-[#f2f5ee] aria-pressed:bg-[#eef2ea]"
              onClick={() => { change(code); setOpen(false); trigger.current?.focus(); }}>
              {code === "ka" ? "ქართული" : "English"}
              {code === locale && <span aria-hidden="true">✓</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
