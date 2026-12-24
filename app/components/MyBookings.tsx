"use client";

import { displayDate, translated } from "@/lib/locale";
import { useTranslations, useLocale } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { bookingKey, bookingsKey, readLocalBookings, removeCancelledBooking } from "@/lib/local-bookings";
import { supabase } from "@/lib/supabase";
import { showToast } from "@/lib/toast";

export default function MyBookings({ services, specialists }: {
  services: { title: string; title_en: string | null }[];
  specialists: { name: string; name_en: string | null }[];
}) {
  const t = useTranslations();
  const locale = useLocale();
  // Keep original names in local storage so legacy booking keys remain stable.
  function serviceTitle(title: string) {
    const matches = services.filter((service) => service.title === title);
    return translated(locale, title, matches.length === 1 ? matches[0].title_en : null);
  }
  function specialistName(name: string) {
    const matches = specialists.filter((specialist) => specialist.name === name);
    return translated(locale, name, matches.length === 1 ? matches[0].name_en : null);
  }

  const panel = useRef<HTMLDialogElement>(null);
  const confirmation = useRef<HTMLDialogElement>(null);
  const submitting = useRef(false);
  const [selectedId, setSelectedId] = useState<string>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [visits, setVisits] = useState<ReturnType<typeof readLocalBookings>>([]);

  useEffect(() => {
    let timer: number;
    const refresh = () => {
      window.clearTimeout(timer);
      setVisits(readLocalBookings());
      timer = window.setTimeout(refresh, 60000 - Date.now() % 60000);
    };
    const sync = (event: StorageEvent) => {
      if (event.key === bookingsKey || event.key === null) refresh();
    };
    refresh();
    window.addEventListener(bookingsKey, refresh);
    window.addEventListener("storage", sync);
    window.addEventListener("pageshow", refresh);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(bookingsKey, refresh);
      window.removeEventListener("storage", sync);
      window.removeEventListener("pageshow", refresh);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  if (!visits.length) return null;
  const upcoming = visits.filter((visit) => visit.upcoming).length;
  const selected = selectedId ? visits.find((visit) => visit.bookingId === selectedId) : undefined;

  async function cancelBooking() {
    if (submitting.current || !selected?.upcoming || !selected.bookingId || !selected.cancellationToken) return;
    submitting.current = true;
    setPending(true);
    setError("");
    try {
      const result = await supabase.rpc("cancel_public_booking", {
        p_booking_id: selected.bookingId,
        p_token: selected.cancellationToken,
      });
      if (result.error) {
        setError(t("cancelFailed"));
        return;
      }
      if (result.data !== true) {
        setError(t("cancelUnavailable"));
        return;
      }
      confirmation.current?.close();
      panel.current?.close();
      const removed = removeCancelledBooking(selected.bookingId);
      showToast(removed ? t("bookingCancelledLabel") : t("cancelLocalUpdateFailed"), removed ? "success" : "info");
    } catch {
      setError(t("connectionError"));
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  return (
    <>
      <button
        type="button"
        id="my-bookings-trigger"
        aria-label={t("upcomingVisits", { upcoming })}
        aria-haspopup="dialog"
        onClick={() => panel.current?.showModal()}
        className="pointer-events-auto relative grid size-13 place-items-center rounded-full border border-[#dfe6d8] bg-[#151716] text-white shadow-lg transition-colors hover:bg-[#394334] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#7b8a67]"
      >
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
          <rect x="3" y="5" width="18" height="16" rx="3" />
          <path d="M7 3v4m10-4v4M3 10h18M8 14h1m3 0h1m3 0h.1M8 17h1m3 0h1" />
        </svg>
        {upcoming > 0 && (
          <span className="absolute -top-1 -right-1 min-w-5 rounded-full border border-white bg-[#dfe8d5] px-1 text-center text-[11px] leading-5 font-black text-[#151716]">
            {upcoming}
          </span>
        )}
      </button>

      <dialog
        ref={panel}
        aria-labelledby="my-bookings-title"
        onClick={(event) => {
          if (event.target === event.currentTarget) panel.current?.close();
        }}
        className="pointer-events-auto fixed inset-x-0 top-auto bottom-0 m-0 max-h-[85dvh] w-full max-w-none translate-y-5 overflow-hidden rounded-t-2xl border border-[#c9d2c3] bg-white text-[#151716] opacity-0 shadow-[0_18px_60px_rgba(21,23,22,0.18)] transition-[opacity,translate,display,overlay] transition-discrete duration-200 ease-out open:flex open:translate-y-0 open:flex-col open:opacity-100 backdrop:bg-[#151716]/40 motion-reduce:transition-none md:right-5 md:bottom-5 md:left-auto md:w-96 md:rounded-none md:backdrop:bg-[#151716]/15 starting:open:translate-y-5 starting:open:opacity-0"
      >
        <header className="flex items-center justify-between border-b border-[#dfe6d8] px-5 py-3">
          <h2 id="my-bookings-title" className="text-lg font-black">{t("myBookings")}</h2>
          <button
            type="button"
            aria-label={t("closeMyBookings")}
            onClick={() => panel.current?.close()}
            className="-mr-2 grid size-11 place-items-center text-2xl font-bold text-[#586256] hover:bg-[#f2f5ee]"
          >
            ×
          </button>
        </header>
        <ol className="divide-y divide-[#dfe6d8] overflow-y-auto overscroll-contain px-5">
          {visits.map((visit) => (
            <li key={bookingKey(visit)} className="py-4 text-sm break-words">
              <div className="flex flex-wrap items-center justify-between gap-2 font-bold text-[#586256]">
                <time dateTime={visit.date}>{displayDate(visit.date, t)}</time>
                <span className="bg-[#eef2ea] px-2 py-1 text-xs font-black tabular-nums">
                  {visit.start} – {visit.end}
                </span>
              </div>
              <p className="mt-2 font-black">{visit.services.map(serviceTitle).join(", ")}</p>
              <p className="mt-1 text-xs text-[#586256]">{t("specialistLabel")} {specialistName(visit.specialist)}</p>
              {visit.past && <p className="mt-2 text-xs font-bold text-[#586256]">{t("thisAppointmentHasEnded")}</p>}
              {visit.upcoming && (visit.bookingId && visit.cancellationToken ? (
                <button
                  type="button"
                  className="mt-3 border border-[#c9d2c3] px-3 py-2.5 text-xs font-bold text-[#586256] transition-colors hover:bg-[#eef2ea]"
                  onClick={() => {
                    setSelectedId(visit.bookingId);
                    setError("");
                    confirmation.current?.showModal();
                  }}
                >
                  {t("cancelBooking")}
                </button>
              ) : (
                <p className="mt-2 text-xs leading-5 text-[#586256]">{t("cancelLegacy")}</p>
              ))}
            </li>
          ))}
        </ol>
        <p className="border-t border-[#dfe6d8] bg-[#f7f8f5] px-5 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))] text-xs leading-5 text-[#586256]">
          {t("deviceNotice")}
        </p>
      </dialog>
      <dialog
        ref={confirmation}
        aria-labelledby="cancel-booking-title"
        onCancel={(event) => { if (submitting.current) event.preventDefault(); }}
        onClose={() => setSelectedId(undefined)}
        className="pointer-events-auto m-auto w-[calc(100%-2.5rem)] max-w-sm border border-[#c9d2c3] bg-white p-5 text-[#151716] shadow-xl backdrop:bg-[#151716]/50"
      >
        <h3 id="cancel-booking-title" className="text-base font-black">{t("cancelConfirm")}</h3>
        {selected && (
          <p className="mt-3 text-sm font-bold text-[#586256]">
            {displayDate(selected.date, t)} · {selected.start} – {selected.end}
            <br />{selected.services.map(serviceTitle).join(", ")} · {specialistName(selected.specialist)}
          </p>
        )}
        {error || (!pending && !selected?.upcoming) ? (
          <p role="alert" className="mt-3 text-xs text-red-700">{error || t("cancelExpired")}</p>
        ) : null}
        <div className="mt-5 flex flex-wrap justify-end gap-2 text-xs font-black">
          <button type="button" disabled={pending} onClick={() => confirmation.current?.close()}
            className="border border-[#c9d2c3] px-5 py-3 hover:bg-[#eef2ea] disabled:opacity-50">
            {t("no")}
          </button>
          <button type="button" disabled={pending || !selected?.upcoming} onClick={cancelBooking}
            className="bg-[#151716] px-4 py-3 text-white hover:bg-[#2f3430] disabled:opacity-50">
            {pending ? t("working") : t("yesCancelBooking")}
          </button>
        </div>
      </dialog>
    </>
  );
}
