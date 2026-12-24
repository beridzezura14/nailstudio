import type { useTranslations } from "next-intl";

type Translator = ReturnType<typeof useTranslations>;

export type Locale = "ka" | "en";

export function basePath(path: string) {
  return path.replace(/^\/en(?=\/|$)/, "") || "/";
}

export function localizedPath(path: string, locale: string) {
  if (locale !== "en" || !path.startsWith("/") || path.startsWith("/admin")) return path;
  return "/en" + path.replace(/^\/(?=#|\?|$)/, "");
}

export function translated(locale: string, original: string, english?: string | null) {
  return locale === "en" ? english?.trim() || original : original;
}

const monthKeys = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
] as const;

// These are studio calendar dates, not instants. Avoid device timezone changes
// and browsers that silently fall back to English for ka-GE.
export function displayDate(value: string, t: Translator) {
  const [year, month, day] = value.split("-").map(Number);
  return t("calendarDate", { day, month: t(monthKeys[month - 1]), year });
}

export function pageCopy(path: string, m: typeof import("../messages/ka.json")) {
  const page = path === "/about" ? m.aboutUs : path === "/gallery" ? m.gallery
    : path === "/admin/login" ? m.signIn : m.admin;
  const title = path === "/" ? m.homeTitle : page + " | " + m.nailStudio;
  const description = path === "/about" ? m.aboutDescription
    : path === "/gallery" ? m.galleryDescription : m.homeDescription;
  return { title, description };
}

export function calendarLabels(t: Translator) {
  return {
    weekdays: [t("mon"), t("tue"), t("wed"), t("thu"), t("fri"), t("sat"), t("sun")],
    months: monthKeys.map((key) => t(key)),
  };
}

export function durationLabel(t: Translator, minutes: number, compact = false) {
  if (minutes < 60) return t(compact ? "shortMinutes" : "durationMinutes", { minutes });
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? t("durationHoursMinutes", { hours, rest }) : t("durationHours", { hours });
}
