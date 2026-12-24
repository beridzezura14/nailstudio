"use client";

import { translated, durationLabel } from "@/lib/locale";
import { useTranslations, useLocale } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LanguageSwitcher } from "./Language";
import BookingForm from "./BookingForm";
import MyBookings from "./MyBookings";
import SpecialistsSection, { type Specialist } from "./SpecialistsSection";
import { createRefresh, watchBookingChannel } from "@/lib/booking-refresh";
import { validateLocalBookings } from "@/lib/local-bookings";
import type { SpecialistTimeOff, TimeOffBySpecialist } from "@/lib/availability";
import { supabase } from "@/lib/supabase";

const STORAGE_KEY = "nail-studio-selected-services";

interface Service {
  id: string;
  title: string;
  title_en: string | null;
  description: string | null;
  description_en: string | null;
  price: number;
  duration_minutes: number;
}

function readStoredServiceIds() {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    const parsed = value ? JSON.parse(value) : [];
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export default function Services() {
  const t = useTranslations();
  const locale = useLocale();
  function formatPrice(price: number) {
    return `₾${Number(price).toLocaleString(locale === "en" ? "en-GB" : "ka-GE")}`;
  }
  const formatDuration = (minutes: number) => durationLabel(t, minutes, true);

  const refreshMonth = useRef<ReturnType<typeof createRefresh> | null>(null);
  const registerMonthRefresh = useCallback((request: ReturnType<typeof createRefresh> | null) => {
    refreshMonth.current = request;
  }, []);
  const [specialists, setSpecialists] = useState<Specialist[]>([]);
  const [timeOffBySpecialist, setTimeOffBySpecialist] = useState<TimeOffBySpecialist>({});
  const [services, setServices] = useState<Service[]>([]);
  const [selectedServiceIds, setSelectedServiceIds] = useState<string[]>([]);
  const [selectedBookingSpecialistId, setSelectedBookingSpecialistId] = useState<
    string | null
  >(null);
  const [bookingOpen, setBookingOpen] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [selectionReady, setSelectionReady] = useState(false);

  const selectedServices = useMemo(
    () => services.filter((service) => selectedServiceIds.includes(service.id)),
    [services, selectedServiceIds]
  );
  const totalDuration = selectedServices.reduce(
    (sum, service) => sum + service.duration_minutes,
    0
  );
  const totalPrice = selectedServices.reduce((sum, service) => sum + service.price, 0);

  useEffect(() => {
    let initialized = false;
    let specialistIds: string | undefined;
    const serviceRows = createRefresh(async (signal) => {
      const { data } = await supabase.from("services")
        .select("id, title, title_en, description, description_en, price, duration_minutes")
        .eq("active", true).order("sort_order").abortSignal(signal).throwOnError();
      const available = new Set(data.map((service) => service.id));
      return () => {
        const stored = initialized ? null : readStoredServiceIds();
        initialized = true;
        setLoadError(false);
        setServices(data);
        setSelectedServiceIds((current) => {
          const next = (stored ?? current).filter((id) => available.has(id));
          return next.length === current.length && next.every((id, i) => current[i] === id)
            ? current : next;
        });
        setSelectionReady(true);
      };
    }, () => setLoadError(true));

    const daysOff = createRefresh(async (signal) => {
      const { data } = await supabase.rpc("public_time_off").abortSignal(signal).throwOnError();
      const groups: TimeOffBySpecialist = {};
      for (const row of data as SpecialistTimeOff[]) (groups[row.specialist_id] ??= []).push(row);
      return () => setTimeOffBySpecialist(groups);
    });
    const specialistRows = createRefresh(async (signal) => {
      const { data } = await supabase.from("specialists")
        .select("id, name, name_en").eq("active", true).order("sort_order").abortSignal(signal).throwOnError();
      const ids = data.map((item) => item.id).sort().join(",");
      return () => {
        // Public time-off visibility also changes when a specialist is activated.
        if (specialistIds !== undefined && specialistIds !== ids) daysOff();
        specialistIds = ids;
        setSpecialists(data);
      };
    });
    const queries = [serviceRows, specialistRows, daysOff];
    const validate = createRefresh((signal) => validateLocalBookings(async (pairs) => {
      const { data } = await supabase.rpc("validate_customer_bookings", { p_bookings: pairs })
        .abortSignal(signal).throwOnError();
      return data;
    }));
    let checked = false;
    const bookingsChanged = () => {
      checked = true;
      validate();
      refreshMonth.current?.();
    };
    const stop = watchBookingChannel(supabase, "public-catalog", (channel) => channel
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "availability_changes", filter: "kind=eq.bookings" }, bookingsChanged)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "availability_changes", filter: "kind=eq.catalog" },
        () => { serviceRows(); specialistRows(); })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "availability_changes", filter: "kind=eq.time_off" }, daysOff),
      () => {
        queries.forEach((query) => query());
        bookingsChanged();
      },
      () => {
        queries.forEach((query) => query.poll());
        // A slow or failed initial subscription still gets one validation.
        if (!checked) bookingsChanged();
        else refreshMonth.current?.poll();
      }
    );
    return () => {
      stop();
      validate.dispose();
      queries.forEach((query) => query.dispose());
    };
  }, []);

  useEffect(() => {
    if (!selectionReady) return;

    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(selectedServiceIds));
  }, [selectedServiceIds, selectionReady]);

  useEffect(() => {
    if (!bookingOpen) return;

    const previousOverflow = document.body.style.overflow;
    const previousPaddingRight = document.body.style.paddingRight;
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;

    document.body.style.overflow = "hidden";
    if (scrollbarWidth > 0) {
      document.body.style.paddingRight = `${scrollbarWidth}px`;
    }

    return () => {
      document.body.style.overflow = previousOverflow;
      document.body.style.paddingRight = previousPaddingRight;
    };
  }, [bookingOpen]);

  useEffect(() => {
    const openSpecialistBooking = (event: Event) => {
      const specialistId = (event as CustomEvent<{ specialistId?: string }>).detail
        ?.specialistId;
      if (!specialistId) return;

      setSelectedBookingSpecialistId(specialistId);
      setBookingOpen(true);
    };

    window.addEventListener("nail-studio:book-specialist", openSpecialistBooking);

    return () => {
      window.removeEventListener("nail-studio:book-specialist", openSpecialistBooking);
    };
  }, []);

  const toggleService = (id: string) => {
    setSelectedBookingSpecialistId(null);
    setSelectedServiceIds((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id]
    );
    setBookingOpen(false);
  };

  const clearSelection = () => {
    setSelectedServiceIds([]);
    setSelectedBookingSpecialistId(null);
    setBookingOpen(false);
  };

  return (
    <>
    <section
      id="services"
      className="bg-[#eef2ea] px-5 py-24 text-[#151716] md:px-10 md:py-32"
    >
      <div className="mx-auto max-w-7xl">
        <div className="mb-14 grid gap-8 md:grid-cols-[0.9fr_1.1fr] md:items-end">
          <div>
            <p className="mb-5 text-xs font-semibold uppercase tracking-[0.42em] text-[#7b8a67]">
              {t("services")}
            </p>

            <h2 className="text-3xl font-black uppercase leading-[0.9] tracking-normal sm:text-4xl md:text-5xl">
              {t("treatmentMenu")}
            </h2>
          </div>

          <p className="max-w-xl text-base leading-8 text-[#586256]">
            {t("selectionHelp")}
          </p>
        </div>

        {loadError && !services.length ? (
          <p className="border border-[#c9d2c3] bg-white px-5 py-4 text-sm font-bold text-[#586256]">
            {t("unableToLoadServices")}
          </p>
        ) : (
          <div className="border-t border-[#c9d2c3]">
            {services.map((service, index) => {
              const isSelected = selectedServiceIds.includes(service.id);

              return (
                <div
                  key={service.id}
                  className={`group grid gap-6 border-b border-[#c9d2c3] px-8 py-8 transition md:grid-cols-[0.15fr_1.2fr_0.35fr_0.3fr_0.25fr] md:items-start ${
                    isSelected ? "bg-white" : "hover:bg-white/80"
                  }`}
                >
                  <p className="text-xs font-bold uppercase tracking-[0.35em] text-[#7b8a67]">
                    {String(index + 1).padStart(2, "0")}
                  </p>

                  <div>
                    <h3 className="text-2xl font-black uppercase tracking-normal md:text-3xl">
                      {translated(locale, service.title, service.title_en)}
                    </h3>

                    <p className="mt-4 max-w-2xl text-sm leading-7 text-[#586256]">
                      {translated(locale, service.description ?? "", service.description_en)}
                    </p>
                  </div>

                  <p className="text-sm font-bold uppercase tracking-[0.25em] text-[#68745f]">
                    {service.duration_minutes} {t("min")}
                  </p>

                  <p className="text-3xl font-black tracking-normal md:text-right">
                    {formatPrice(service.price)}
                  </p>

                  <button
                    type="button"
                    onClick={() => toggleService(service.id)}
                    className={`h-11 border px-4 text-[10px] font-black uppercase tracking-[0.22em] transition-colors md:justify-self-end ${
                      isSelected
                        ? "border-[#151716] bg-[#151716] text-white"
                        : "border-[#151716] text-[#151716] hover:bg-[#151716] hover:text-white"
                    }`}
                  >
                    {isSelected ? t("selected") : t("select")}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div hidden={bookingOpen} className="pointer-events-none fixed right-5 bottom-[calc(1.25rem+env(safe-area-inset-bottom))] z-[70] flex w-[calc(100%-2.5rem)] max-w-md flex-col items-end gap-3">
        <MyBookings services={services} specialists={specialists} />
      {selectedServices.length > 0 && !bookingOpen ? (
        <div className="pointer-events-auto max-h-[calc(100dvh-8rem)] w-full overflow-y-auto border border-[#c9d2c3] bg-white p-4 shadow-[0_18px_60px_rgba(21,23,22,0.18)]">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-[10px] font-black uppercase tracking-[0.28em] text-[#7b8a67]">
                {t("selectedServices")}
              </p>
              <p className="mt-1 text-base font-black">
                {t("selectedCount", { count: selectedServices.length })} {formatDuration(totalDuration)}
              </p>
              <p className="mt-1 text-xs font-bold text-[#586256]">
                {selectedServices.map((service) => translated(locale, service.title, service.title_en)).join(", ")}
              </p>
              <p className="mt-1 text-xs font-black text-[#151716]">
                {formatPrice(totalPrice)}
              </p>
            </div>

            <button
              type="button"
              onClick={clearSelection}
              className="text-lg font-black leading-none text-[#586256] hover:text-[#151716]"
              aria-label={t("clearSelectedServices")}
            >
              ×
            </button>
          </div>

            <button
              type="button"
              onClick={() => {
                setSelectedBookingSpecialistId(null);
                setBookingOpen(true);
              }}
            className="mt-4 w-full bg-[#151716] py-3.5 text-[10px] font-black uppercase tracking-[0.28em] text-white transition-colors hover:bg-[#2f3430]"
          >
            {t("bookNow")}
          </button>
        </div>
      ) : null}

      </div>

      {(selectedServices.length > 0 || selectedBookingSpecialistId) && bookingOpen ? (
        <div
          className="fixed inset-0 z-[90] overflow-y-auto bg-[#151716]/62 px-4 py-5 backdrop-blur-sm md:py-8"
          role="dialog"
          aria-modal="true"
        >
          <div className="mx-auto w-full max-w-2xl border border-[#c9d2c3] bg-white shadow-[0_28px_90px_rgba(21,23,22,0.28)]">
            <div className="flex items-start justify-between gap-4 border-b border-[#c9d2c3] px-4 py-3 md:px-6">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.28em] text-[#7b8a67]">
                  {t("bookNow")}
                </p>
                <h3 className="mt-1 text-lg font-black md:text-xl">
                  {t("chooseYourAppointmentTime")}
                </h3>
              </div>

              <div className="flex items-center gap-2">
                <LanguageSwitcher />
                <button
                  type="button"
                  onClick={() => {
                    setBookingOpen(false);
                    setSelectedBookingSpecialistId(null);
                  }}
                  className="text-2xl font-black leading-none text-[#586256] hover:text-[#151716]"
                  aria-label={t("closeBookingWindow")}
                >
                  ×
                </button>
              </div>
            </div>

            <BookingForm
              registerMonthRefresh={registerMonthRefresh}
              services={services}
              specialists={specialists}
              timeOffBySpecialist={timeOffBySpecialist}
              selectedServiceIds={selectedServiceIds}
              preferredSpecialistId={selectedBookingSpecialistId}
              onServiceIdsChange={setSelectedServiceIds}
              onBooked={() => {
                setSelectedServiceIds([]);
                setBookingOpen(false);
                setSelectedBookingSpecialistId(null);
              }}
            />
          </div>
        </div>
      ) : null}
    </section>
    <SpecialistsSection specialists={specialists} timeOffBySpecialist={timeOffBySpecialist} />
    </>
  );
}
