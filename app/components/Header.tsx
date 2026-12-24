"use client";

import StudioLogo from "@/app/components/StudioLogo";
import { useTranslations } from "next-intl";
import { Link, LanguageSwitcher } from "@/app/components/Language";
import { type MouseEvent, useState } from "react";

export default function Header() {
  const t = useTranslations();
  const navItems = [
    { label: t("home"), href: "/" },
    { label: t("services"), href: "/#services" },
    { label: t("aboutUs"), href: "/about" },
    { label: t("gallery"), href: "/gallery" },
    { label: t("contact"), href: "/#contact" },
  ];

  const [menuOpen, setMenuOpen] = useState(false);

  const closeMenu = () => setMenuOpen(false);

  const handleNavClick = (
    event: MouseEvent<HTMLAnchorElement>,
    href: string,
  ) => {
    closeMenu();

    if (!href.startsWith("/#") || !["/", "/en"].includes(window.location.pathname)) {
      return;
    }

    event.preventDefault();

    window.setTimeout(() => {
      const target = document.getElementById(href.slice(2));
      if (!target) return;

      const headerHeight =
        document.querySelector("header")?.getBoundingClientRect().height ?? 0;
      const targetTop =
        target.getBoundingClientRect().top + window.scrollY - headerHeight - 12;

      window.history.pushState(null, "", href.replace("/", ""));
      window.scrollTo({ top: Math.max(0, targetTop), behavior: "smooth" });
    }, 180);
  };

  return (
    <header className="sticky top-0 z-50 border-b border-[#d5ddd0]/80 bg-[#f7f8f5]/94 backdrop-blur-xl">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 md:px-10">
        <div className="flex min-h-16 items-center justify-between gap-2 sm:gap-4">
          <Link
            href="/"
            onClick={closeMenu}
            className="flex min-w-0 items-center gap-3 text-[#151716]"
            aria-label={t("nailStudioHomepage")}
          >
            <StudioLogo />
          </Link>

          <nav
            className="font-caps hidden items-center gap-5 text-[11px] font-bold uppercase text-[#586256] lg:flex xl:gap-7"
            aria-label={t("mainNavigation")}
          >
            {navItems.map((item) => (
              <Link
                key={`${item.label}-${item.href}`}
                href={item.href}
                onClick={(event) => handleNavClick(event, item.href)}
                className="transition-colors hover:text-[#151716]"
              >
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            <LanguageSwitcher />
            <Link
              href="/#services"
              onClick={(event) => handleNavClick(event, "/#services")}
              className="font-caps hidden border border-[#151716] bg-[#151716] px-4 py-3 text-[10px] font-black uppercase text-white transition-colors hover:bg-[#2f3430] sm:block"
            >
              {t("bookNow")}
            </Link>

            <button
              type="button"
              onClick={() => setMenuOpen((current) => !current)}
              className="font-caps border border-[#151716] px-3 py-2 text-[10px] font-black uppercase text-[#151716] lg:hidden"
              aria-expanded={menuOpen}
              aria-controls="mobile-menu"
            >
              {menuOpen ? t("close") : t("menu")}
            </button>
          </div>
        </div>

        <div
          id="mobile-menu"
          className={`grid overflow-hidden transition-[grid-template-rows,opacity] duration-300 ease-out lg:hidden ${
            menuOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
          }`}
        >
          <div className="min-h-0 overflow-hidden">
            <div className="border-t border-[#dfe6d8] py-3">
              <nav
                className="font-caps grid gap-1 text-[12px] font-black uppercase text-[#151716]"
                aria-label={t("mobileNavigation")}
              >
                {navItems.map((item) => (
                  <Link
                    key={`${item.label}-${item.href}-mobile`}
                    href={item.href}
                    onClick={(event) => handleNavClick(event, item.href)}
                    className="border-b border-[#dfe6d8] px-1 py-3"
                  >
                    {item.label}
                  </Link>
                ))}
                <Link
                  href="/#services"
                  onClick={(event) => handleNavClick(event, "/#services")}
                  className="mt-2 bg-[#151716] px-4 py-3 text-center text-white"
                >
                  {t("bookNow")}
                </Link>
              </nav>
            </div>
          </div>
        </div>
      </div>
    </header>
  );
}
