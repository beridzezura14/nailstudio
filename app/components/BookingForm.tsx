"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { AvailableSlot, getAvailableSlots } from "@/lib/scheduling";
import { showToast } from "@/lib/toast";
import { getBookingErrorMessage } from "@/lib/booking-errors";
import { createRefresh, useBookingClock, watchBookingChannel } from "@/lib/booking-refresh";
import { saveLocalBooking } from "@/lib/local-bookings";
import {
  TimeOffBySpecialist,
  WorkingDaysBySpecialist,
  specialistIsTimeOffOnDate,
  specialistWorksOnDate,
} from "@/lib/availability";

const WEEKDAYS = ["ორშ", "სამ", "ოთხ", "ხუთ", "პარ", "შაბ", "კვი"];
const MONTH_NAMES = [
  "იანვარი",
  "თებერვალი",
  "მარტი",
  "აპრილი",
  "მაისი",
  "ივნისი",
  "ივლისი",
  "აგვისტო",
  "სექტემბერი",
  "ოქტომბერი",
  "ნოემბერი",
  "დეკემბერი",
];

interface BookingRange {
  id?: string;
  start_time: string;
  end_time: string;
}

interface Service {
  id: string;
  title: string;
  duration_minutes: number;
}

interface Specialist {
  id: string;
  name: string;
}

interface BookingFormProps {
  services: Service[];
  specialists: Specialist[];
  timeOffBySpecialist: TimeOffBySpecialist;
  selectedServiceIds: string[];
  preferredSpecialistId?: string | null;
  onServiceIdsChange: (serviceIds: string[]) => void;
  onBooked?: () => void;
}

function formatDateString(date: Date) {
  const offset = date.getTimezoneOffset();
  const adjustedDate = new Date(date.getTime() - offset * 60 * 1000);
  return adjustedDate.toISOString().split("T")[0];
}

function parseDateString(dateString: string) {
  const [year, month, day] = dateString.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function formatDuration(minutes: number) {
  if (minutes < 60) return `${minutes}წთ`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours}სთ ${rest}წთ` : `${hours}სთ`;
}

export default function BookingForm({
  services,
  specialists,
  timeOffBySpecialist,
  selectedServiceIds,
  preferredSpecialistId = null,
  onServiceIdsChange,
  onBooked,
}: BookingFormProps) {
  const [clientName, setClientName] = useState("");
  const [clientPhone, setClientPhone] = useState("");
  const [currentDate, setCurrentDate] = useState(new Date());
  const [selectedDateStr, setSelectedDateStr] = useState("");
  const [selectedSlot, setSelectedSlot] = useState<AvailableSlot | null>(null);
  const [specialistServiceIds, setSpecialistServiceIds] = useState<
    Record<string, string[]>
  >({});
  const [workingDaysBySpecialist, setWorkingDaysBySpecialist] =
    useState<WorkingDaysBySpecialist>({});
  const [chosenSpecialist, setSelectedSpecialistId] = useState(preferredSpecialistId || "");
  const [month, setMonth] = useState<{ key: string; days: Record<string, BookingRange[]> }>();
  const refreshMonth = useRef<ReturnType<typeof createRefresh> | null>(null);
  const visibleCatalog = useRef({ services, specialists });
  const refreshEligibility = useRef<{ links: () => void; days: () => void } | null>(null);
  const submitting = useRef(false);
  const [loading, setLoading] = useState(false);
  const [currentStep, setCurrentStep] = useState(1);

  const selectedServices = services.filter((service) =>
    selectedServiceIds.includes(service.id)
  );
  const primaryService = selectedServices[0];
  const totalDuration = selectedServices.reduce(
    (sum, service) => sum + service.duration_minutes,
    0
  );
  const now = useBookingClock();
  const todayStr = formatDateString(now);
  const eligibleSpecialists = useMemo(
    () =>
      specialists.filter((specialist) => {
        const serviceIdsForSpecialist = specialistServiceIds[specialist.id] || [];
        const isOnVacationToday = specialistIsTimeOffOnDate(
          specialist.id,
          timeOffBySpecialist,
          todayStr
        );

        return (
          !isOnVacationToday &&
          selectedServiceIds.every((id) => serviceIdsForSpecialist.includes(id))
        );
      }),
    [selectedServiceIds, specialistServiceIds, specialists, timeOffBySpecialist, todayStr]
  );

  const selectedSpecialistId = !selectedServiceIds.length ? ""
    : eligibleSpecialists.some((s) => s.id === chosenSpecialist)
      ? chosenSpecialist : eligibleSpecialists[0]?.id || "";
  const rangeStart = formatDateString(new Date(currentDate.getFullYear(), currentDate.getMonth(), 1));
  const rangeEnd = formatDateString(new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 0));
  const monthKey = selectedSpecialistId + ":" + rangeStart;
  const monthBookingsLoaded = month?.key === monthKey;
  const monthBookings = monthBookingsLoaded ? month.days : {};
  const dayBookings = monthBookingsLoaded ? monthBookings[selectedDateStr] ?? [] : null;
  const selectedDateSpecialistAvailable = useMemo(() => {
    if (!selectedSpecialistId || !selectedDateStr) return false;

    return specialistWorksOnDate(
      selectedSpecialistId,
      parseDateString(selectedDateStr),
      workingDaysBySpecialist,
      timeOffBySpecialist,
      selectedDateStr
    );
  }, [
    selectedDateStr,
    selectedSpecialistId,
    timeOffBySpecialist,
    workingDaysBySpecialist,
  ]);
  const availableSlots = totalDuration && selectedDateSpecialistAvailable && dayBookings
    ? getAvailableSlots(dayBookings, totalDuration, undefined, selectedDateStr)
    : [];

  const today = new Date(now);
  today.setHours(0, 0, 0, 0);

  const maxDate = new Date();
  maxDate.setMonth(maxDate.getMonth() + 2);

  useEffect(() => {
    if (!selectedSpecialistId) return;
    const request = createRefresh(async (signal) => {
      const { data } = await supabase.rpc("public_availability", {
        p_specialist_id: selectedSpecialistId, p_from: rangeStart, p_to: rangeEnd,
      }).abortSignal(signal).throwOnError();
      const days: Record<string, BookingRange[]> = {};
      for (const row of data as (BookingRange & { booking_date: string })[]) {
        (days[row.booking_date] ??= []).push(row);
      }
      return () => setMonth({ key: monthKey, days });
    });
    refreshMonth.current = request;
    request();
    return () => {
      refreshMonth.current = null;
      request.dispose();
    };
  }, [selectedSpecialistId, monthKey, rangeStart, rangeEnd]);

  useEffect(() => {
    const links = createRefresh(async (signal) => {
      const { data } = await supabase.from("specialist_services")
        .select("specialist_id, service_id").abortSignal(signal).throwOnError();
      const groups: Record<string, string[]> = {};
      for (const row of data) (groups[row.specialist_id] ??= []).push(row.service_id);
      return () => setSpecialistServiceIds(groups);
    });
    const days = createRefresh(async (signal) => {
      const { data } = await supabase.from("specialist_working_days")
        .select("specialist_id, weekday").abortSignal(signal).throwOnError();
      const groups: WorkingDaysBySpecialist = {};
      for (const row of data) (groups[row.specialist_id] ??= []).push(row.weekday);
      return () => setWorkingDaysBySpecialist(groups);
    });
    refreshEligibility.current = { links, days };
    const refresh = () => refreshMonth.current?.();
    const stop = watchBookingChannel(supabase, "booking-form", (channel) => channel
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "availability_changes", filter: "kind=eq.bookings" }, refresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "specialist_services" }, links)
      .on("postgres_changes", { event: "*", schema: "public", table: "specialist_working_days" }, days),
      () => { links(); days(); refresh(); },
      () => { links.poll(); days.poll(); refreshMonth.current?.poll(); },
      refresh
    );
    return () => {
      stop();
      refreshEligibility.current = null;
      links.dispose();
      days.dispose();
    };
  }, []);

  // RLS can reveal existing links/days when an inactive row becomes active.
  useEffect(() => {
    const previous = visibleCatalog.current;
    const newSpecialist = specialists.some((s) => !previous.specialists.some((old) => old.id === s.id));
    if (newSpecialist || services.some((s) => !previous.services.some((old) => old.id === s.id))) {
      refreshEligibility.current?.links();
    }
    if (newSpecialist) refreshEligibility.current?.days();
    visibleCatalog.current = { services, specialists };
  }, [services, specialists]);

  useEffect(() => {
    if (!preferredSpecialistId || selectedServiceIds.length || !services.length) {
      return;
    }

    const preferredServiceIds = specialistServiceIds[preferredSpecialistId] || [];
    const firstPreferredService = services.find((service) =>
      preferredServiceIds.includes(service.id)
    );

    if (!firstPreferredService) return;

    onServiceIdsChange([firstPreferredService.id]);
  }, [
    onServiceIdsChange,
    preferredSpecialistId,
    selectedServiceIds.length,
    services,
    specialistServiceIds,
  ]);

  if (selectedDateStr && (!selectedDateSpecialistAvailable || chosenSpecialist !== selectedSpecialistId)) {
    setSelectedDateStr("");
    setSelectedSlot(null);
    setCurrentStep(1);
  } else if (selectedSlot && monthBookingsLoaded && !loading &&
    !availableSlots.some((slot) => slot.start === selectedSlot.start && slot.end === selectedSlot.end)) {
    setSelectedSlot(null);
    setCurrentStep(2);
  }

  const getDaysInMonth = () => {
    const year = currentDate.getFullYear();
    const month = currentDate.getMonth();
    const firstDayOfMonth = new Date(year, month, 1);
    const lastDayOfMonth = new Date(year, month + 1, 0);

    let startDayOfWeek = firstDayOfMonth.getDay() - 1;
    if (startDayOfWeek === -1) startDayOfWeek = 6;

    const days: Array<Date | null> = [];
    for (let i = 0; i < startDayOfWeek; i++) days.push(null);
    for (let i = 1; i <= lastDayOfMonth.getDate(); i++) {
      days.push(new Date(year, month, i));
    }
    return days;
  };

  const handleMonthChange = (direction: "next" | "prev") => {
    const newDate = new Date(currentDate.getFullYear(), currentDate.getMonth(), 1);
    newDate.setMonth(newDate.getMonth() + (direction === "next" ? 1 : -1));

    if (
      newDate >= new Date(today.getFullYear(), today.getMonth(), 1) &&
      newDate <= maxDate
    ) {
      setCurrentDate(newDate);
      setSelectedDateStr("");
      setSelectedSlot(null);
    }
  };

  const toggleService = (id: string) => {
    const exists = selectedServiceIds.includes(id);
    if (exists && selectedServiceIds.length === 1) return;

    const next = exists
      ? selectedServiceIds.filter((item) => item !== id)
      : [...selectedServiceIds, id];

    onServiceIdsChange(next);
    setSelectedSpecialistId("");
    setSelectedDateStr("");
    setSelectedSlot(null);
    setCurrentStep(1);
  };

  const handleBooking = async (event: React.FormEvent) => {
    event.preventDefault();
    if (
      submitting.current ||
      !selectedDateStr ||
      !selectedSlot ||
      !selectedSpecialistId ||
      !primaryService ||
      !clientName ||
      !clientPhone
    ) {
      return;
    }

    const isSelectedSlotAvailable = availableSlots.some(
      (slot) => slot.start === selectedSlot.start && slot.end === selectedSlot.end
    );

    if (!selectedDateSpecialistAvailable) {
      showToast("სპეციალისტი არჩეულ დღეს ხელმისაწვდომი არ არის.", "error");
      setSelectedDateStr("");
      setSelectedSlot(null);
      setCurrentStep(1);
      return;
    }

    if (!isSelectedSlotAvailable) {
      showToast("არჩეული დრო უკვე გასულია ან აღარ არის თავისუფალი. აირჩიე სხვა დრო.", "error");
      setSelectedSlot(null);
      return;
    }

    submitting.current = true;
    setLoading(true);
    const { data, error } = await supabase.rpc("create_public_booking", {
      p_service_id: primaryService.id,
      p_specialist_id: selectedSpecialistId,
      p_client_name: clientName,
      p_client_phone: clientPhone,
      p_booking_date: selectedDateStr,
      p_start_time: selectedSlot.start,
      p_end_time: selectedSlot.end,
      p_service_ids: selectedServiceIds,
    });

    submitting.current = false;
    setLoading(false);

    if (error) {
      showToast(getBookingErrorMessage(error), "error");
      if (error.code === "23P01") {
        setSelectedSlot(null);
        setCurrentStep(2);
        refreshMonth.current?.();
        return;
      }
      if (
        error.message.includes("specialist is unavailable on this date") ||
        error.message.includes("specialist is not working on this weekday")
      ) {
        setSelectedDateStr("");
        setSelectedSlot(null);
        setCurrentStep(1);
      }
      return;
    }

    const specialist = specialists.find((item) => item.id === selectedSpecialistId);
    if (specialist) {
      saveLocalBooking({
        bookingId: data?.booking_id,
        cancellationToken: data?.cancellation_token,
        services: selectedServices.map((service) => service.title),
        specialist: specialist.name,
        date: selectedDateStr,
        start: selectedSlot.start,
        end: selectedSlot.end,
      });
    }
    showToast("ჯავშანი წარმატებით დაფიქსირდა!", "success");
    setSelectedSlot(null);
    setClientName("");
    setClientPhone("");
    setCurrentStep(1);
    onBooked?.();
  };

  const calendarDays = getDaysInMonth();
  const wizardSteps = [
    { number: 1, label: "დღე" },
    { number: 2, label: "დრო" },
    { number: 3, label: "კონტაქტი" },
  ];

  return (
    <div className="w-full bg-white p-4 md:p-6">
      <div className="mb-5 flex items-center gap-3">
        {wizardSteps.map((step, index) => {
          const isActive = currentStep === step.number;
          const isDone = currentStep > step.number;

          return (
            <div key={step.number} className="flex flex-1 items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  if (step.number === 2 && !selectedDateStr) return;
                  if (step.number === 3 && !selectedSlot) return;
                  setCurrentStep(step.number);
                }}
                className={`grid h-9 w-9 shrink-0 place-items-center border text-xs font-black transition-colors ${
                  isActive || isDone
                    ? "border-[#151716] bg-[#151716] text-white"
                    : "border-[#c9d2c3] bg-white text-[#586256]"
                }`}
                aria-label={`ნაბიჯი ${step.number}: ${step.label}`}
              >
                {step.number}
              </button>
              {index < wizardSteps.length - 1 ? (
                <span
                  className={`h-px flex-1 ${
                    currentStep > step.number ? "bg-[#151716]" : "bg-[#c9d2c3]"
                  }`}
                />
              ) : null}
            </div>
          );
        })}
      </div>

      <div className="mb-5 grid gap-2 border-b border-[#dfe6d8] pb-4 sm:grid-cols-3">
        <div className="bg-[#f7f8f5] px-3 py-2">
          <p className="text-[9px] font-black uppercase tracking-[0.22em] text-[#7b8a67]">
            სერვისები
          </p>
          <p className="mt-1 text-sm font-black">
            {selectedServices.length || "აირჩიე"} · {formatDuration(totalDuration || 0)}
          </p>
        </div>
        <div className="bg-[#f7f8f5] px-3 py-2">
          <p className="text-[9px] font-black uppercase tracking-[0.22em] text-[#7b8a67]">
            დღე
          </p>
          <p className="mt-1 text-sm font-black">{selectedDateStr || "აირჩიე"}</p>
        </div>
        <div className="bg-[#f7f8f5] px-3 py-2">
          <p className="text-[9px] font-black uppercase tracking-[0.22em] text-[#7b8a67]">
            საათი
          </p>
          <p className="mt-1 text-sm font-black">
            {selectedSlot ? `${selectedSlot.start} - ${selectedSlot.end}` : "აირჩიე"}
          </p>
        </div>
      </div>

      <form onSubmit={handleBooking} className="space-y-5 text-[#151716]">
        <section>
          <h4 className="mb-3 text-xs font-black uppercase tracking-[0.18em]">
            მონიშნე სერვისები
          </h4>

          <div className="grid max-h-36 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
            {services.map((service) => {
              const isSelected = selectedServiceIds.includes(service.id);

              return (
                <button
                  key={service.id}
                  type="button"
                  onClick={() => toggleService(service.id)}
                  className={`flex items-center justify-between gap-3 border px-3 py-2 text-left text-xs transition-colors ${
                    isSelected
                      ? "border-[#151716] bg-[#151716] text-white"
                      : "border-[#dfe6d8] text-[#151716] hover:border-[#151716]"
                  }`}
                >
                  <span className="font-black">{service.title}</span>
                  <span className={isSelected ? "text-white/70" : "text-[#586256]"}>
                    {formatDuration(service.duration_minutes)}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        <section>
          <h4 className="mb-3 text-xs font-black uppercase tracking-[0.18em]">
            სპეციალისტი
          </h4>

          {eligibleSpecialists.length ? (
            <div className="grid gap-2 sm:grid-cols-2">
              {eligibleSpecialists.map((specialist) => {
                const isSelected = selectedSpecialistId === specialist.id;

                return (
                  <button
                    key={specialist.id}
                    type="button"
                    onClick={() => {
                      setSelectedSpecialistId(specialist.id);
                      setSelectedDateStr("");
                      setSelectedSlot(null);
                      setCurrentStep(1);
                    }}
                    className={`border px-3 py-3 text-left text-xs font-black transition-colors ${
                      isSelected
                        ? "border-[#151716] bg-[#151716] text-white"
                        : "border-[#dfe6d8] text-[#151716] hover:border-[#151716]"
                    }`}
                  >
                    {specialist.name}
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="border border-[#dfe6d8] bg-[#f7f8f5] px-3 py-3 text-sm font-semibold text-[#586256]">
              არჩეულ სერვისებზე სპეციალისტი ჯერ არ არის მიბმული.
            </p>
          )}
        </section>

        {currentStep === 1 ? (
          <section>
            <h4 className="mb-3 text-xs font-black uppercase tracking-[0.18em]">
              აირჩიე დღე
            </h4>

            <div className="mb-3 flex items-center justify-between border-b border-[#151716] pb-2">
              <h5 className="text-sm font-black uppercase tracking-[0.08em]">
                {MONTH_NAMES[currentDate.getMonth()]} {currentDate.getFullYear()}
              </h5>
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => handleMonthChange("prev")}
                  className="px-1 text-[10px] font-black uppercase tracking-[0.18em] text-[#7b8a67] transition-colors hover:text-[#151716]"
                >
                  წინა
                </button>
                <button
                  type="button"
                  onClick={() => handleMonthChange("next")}
                  className="px-1 text-[10px] font-black uppercase tracking-[0.18em] text-[#7b8a67] transition-colors hover:text-[#151716]"
                >
                  შემდეგი
                </button>
              </div>
            </div>

            <div className="mb-2 grid grid-cols-7 text-center text-[8px] font-bold tracking-widest text-[#7b8a67]/80">
              {WEEKDAYS.map((day) => (
                <div key={day}>{day}</div>
              ))}
            </div>

            <div className="grid w-full grid-cols-7 gap-px border border-[#dfe6d8] bg-[#dfe6d8]">
              {calendarDays.map((date, index) => {
                if (!date) {
                  return <div key={`empty-${index}`} className="h-10 bg-white sm:h-12" />;
                }

                const dateStr = formatDateString(date);
                const isPast = date < today;
                const isSelected = selectedDateStr === dateStr;
                const specialistIsOnVacation =
                  !!selectedSpecialistId &&
                  specialistIsTimeOffOnDate(
                    selectedSpecialistId,
                    timeOffBySpecialist,
                    dateStr
                  );
                const specialistIsAvailable =
                  !selectedSpecialistId ||
                  specialistWorksOnDate(
                    selectedSpecialistId,
                    date,
                    workingDaysBySpecialist,
                    timeOffBySpecialist,
                    dateStr
                  );
                const dateBookings = monthBookings[dateStr] || [];
                const dayHasAvailableSlot =
                  totalDuration > 0 &&
                  getAvailableSlots(dateBookings, totalDuration, undefined, dateStr).length > 0;
                const isUnavailable =
                  monthBookingsLoaded && totalDuration > 0 && !dayHasAvailableSlot;
                const isDisabled =
                  isPast ||
                  !monthBookingsLoaded ||
                  totalDuration === 0 ||
                  !selectedSpecialistId ||
                  !specialistIsAvailable ||
                  isUnavailable;

                return (
                  <button
                    key={dateStr}
                    type="button"
                    disabled={isDisabled}
                    onClick={() => {
                      if (isDisabled) return;
                      setSelectedSpecialistId(selectedSpecialistId);
                      setSelectedDateStr(dateStr);
                      setSelectedSlot(null);
                      setCurrentStep(2);
                    }}
                    className={`relative flex h-12 w-full flex-col items-center justify-center gap-0.5 bg-white text-sm font-bold transition-all sm:h-14 ${
                      isDisabled
                        ? "cursor-not-allowed bg-[#f2f5ee] text-[#9aa697]"
                        : "text-[#151716] hover:bg-[#edf3e8]"
                    } ${isSelected ? "!bg-[#151716] text-white" : ""}`}
                    title={
                      !specialistIsAvailable
                        ? specialistIsOnVacation
                          ? "სპეციალისტი ამ დღეს ხელმისაწვდომი არ არის"
                          : "სპეციალისტი ამ დღეს არ მუშაობს"
                        : isUnavailable
                          ? "არჩეული სერვისებისთვის თავისუფალი დრო არ არის"
                          : undefined
                    }
                  >
                    <span className={isDisabled ? "line-through" : ""}>
                      {date.getDate()}
                    </span>
                    {!isDisabled && monthBookingsLoaded ? (
                      <span className="absolute bottom-1 h-1 w-1 rounded-full bg-green-700" />
                    ) : null}
                  </button>
                );
              })}
            </div>
          </section>
        ) : null}

        {currentStep === 2 && selectedDateStr ? (
          <section>
            <h4 className="mb-3 text-xs font-black uppercase tracking-[0.18em]">
              აირჩიე საათი · {formatDuration(totalDuration)}
            </h4>

            <div className="grid max-h-64 grid-cols-2 gap-2 overflow-y-auto pr-1 md:grid-cols-3">
              {availableSlots.length === 0 ? (
                <p className="text-sm font-semibold text-[#586256]">
                  {dayBookings ? "ამ დღეს არჩეული სერვისებისთვის თავისუფალი დრო აღარ არის." : "თავისუფალი დრო მოწმდება…"}
                </p>
              ) : (
                availableSlots.map((slot) => {
                  const isSelected = selectedSlot?.start === slot.start;

                  return (
                    <button
                      key={`${slot.start}-${slot.end}`}
                      type="button"
                      onClick={() => {
                        setSelectedSlot(slot);
                        setCurrentStep(3);
                      }}
                      className={`border px-3 py-3 text-center text-[11px] font-bold tracking-widest transition-all ${
                        isSelected
                          ? "border-[#151716] bg-[#151716] text-white"
                          : "border-[#c9d2c3] text-[#151716] hover:border-[#151716]"
                      }`}
                    >
                      {slot.start} - {slot.end}
                    </button>
                  );
                })
              )}
            </div>

            <button
              type="button"
              onClick={() => setCurrentStep(1)}
              className="mt-4 text-[10px] font-black uppercase tracking-[0.24em] text-[#586256] hover:text-[#151716]"
            >
              უკან
            </button>
          </section>
        ) : null}

        {currentStep === 3 ? (
          <section>
            <h4 className="mb-3 text-xs font-black uppercase tracking-[0.18em]">
              საკონტაქტო ინფორმაცია
            </h4>

            <div className="grid gap-5 md:grid-cols-2">
              <label className="border-b border-[#c9d2c3] pb-2 transition-colors focus-within:border-[#151716]">
                <span className="mb-1.5 block text-[9px] font-bold uppercase tracking-[0.3em] text-[#7b8a67]">
                  სახელი
                </span>
                <input
                  type="text"
                  required
                  value={clientName}
                  onChange={(event) => setClientName(event.target.value)}
                  placeholder="მარიამი"
                  className="w-full bg-transparent text-sm font-bold tracking-wide placeholder-[#c9d2c3] focus:outline-none"
                />
              </label>

              <label className="border-b border-[#c9d2c3] pb-2 transition-colors focus-within:border-[#151716]">
                <span className="mb-1.5 block text-[9px] font-bold uppercase tracking-[0.3em] text-[#7b8a67]">
                  ტელეფონი
                </span>
                <input
                  type="tel"
                  required
                  value={clientPhone}
                  onChange={(event) => setClientPhone(event.target.value)}
                  placeholder="+995 599 XX XX XX"
                  className="w-full bg-transparent text-sm font-bold tracking-widest placeholder-[#c9d2c3] focus:outline-none"
                />
              </label>
            </div>

            <button
              type="button"
              onClick={() => setCurrentStep(2)}
              className="mt-4 text-[10px] font-black uppercase tracking-[0.24em] text-[#586256] hover:text-[#151716]"
            >
              უკან
            </button>
          </section>
        ) : null}

        {currentStep === 3 ? (
          <button
            type="submit"
            disabled={loading || !selectedSlot || !primaryService}
            className="w-full bg-[#151716] py-3.5 text-[10px] font-bold uppercase tracking-[0.3em] text-white transition-all hover:bg-[#2f3430] active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-neutral-100 disabled:text-neutral-300"
          >
            {loading ? "იგზავნება..." : "დადასტურება"}
          </button>
        ) : null}
      </form>
    </div>
  );
}
