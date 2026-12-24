"use client";

import StudioLogo from "@/app/components/StudioLogo";
import ka from "@/messages/ka.json";
import { calendarLabels, translated, displayDate, durationLabel } from "@/lib/locale";
import { useTranslations, useLocale } from "next-intl";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Link, LanguageSwitcher } from "@/app/components/Language";
import { supabase } from "@/lib/supabase";
import { createRefresh, useBookingClock, watchBookingChannel } from "@/lib/booking-refresh";
import { createBookingTracker } from "@/lib/booking-notifications";
import BookingNotifications, { type BookingNotificationHandle } from "./BookingNotifications";
import { ServiceAdmin, useServiceDraft, type AdminService } from "./ServiceAdmin";
import { ChangePasswordDialog } from "./ChangePasswordDialog";
import { SpecialistAdmin, useSpecialistDraft, type AdminSpecialist } from "./SpecialistAdmin";
import {
  BUSINESS_END_MINUTES,
  BUSINESS_START_MINUTES,
  SLOT_STEP_MINUTES,
  AvailableSlot,
  getAvailableGaps,
  getAvailableSlots,
  timeToMinutes,
} from "@/lib/scheduling";
import { showToast } from "@/lib/toast";
import { getBookingErrorMessage } from "@/lib/booking-errors";
import {
  SpecialistTimeOff,
  TimeOffBySpecialist,
  WorkingDaysBySpecialist,
  specialistIsTimeOffOnDate,
  specialistWorksOnDate,
} from "@/lib/availability";

const ARCHIVE_PAGE_SIZE = 10;

interface Booking {
  id: string;
  client_name: string;
  client_phone: string;
  booking_date: string;
  start_time: string;
  end_time: string;
  service_id: string | null;
  specialist_id?: string | null;
  booking_source?: string | null;
  status?: string | null;
  completed_at?: string | null;
  archived_at?: string | null;
}

type BookingWithServices = Booking & {
  booking_services: { service_id: string; sort_order: number }[];
};

function formatDateString(date: Date) {
  const offset = date.getTimezoneOffset();
  const adjustedDate = new Date(date.getTime() - offset * 60 * 1000);
  return adjustedDate.toISOString().split("T")[0];
}

function parseDateString(dateString: string) {
  const [year, month, day] = dateString.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function getDaysInMonth(baseDate: Date) {
  const year = baseDate.getFullYear();
  const month = baseDate.getMonth();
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
}

function TrashIcon() {
  return (
    <svg
      aria-hidden="true"
      className="h-4 w-4"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2"
      viewBox="0 0 24 24"
    >
      <path d="M3 6h18" />
      <path d="M8 6V4h8v2" />
      <path d="M6 6l1 15h10l1-15" />
      <path d="M10 11v6" />
      <path d="M14 11v6" />
    </svg>
  );
}

function escapeCsvCell(value: string | number | null | undefined) {
  const text = String(value ?? "");
  return `"${text.replace(/"/g, '""')}"`;
}

function isBookingOverdue(booking: Booking, todayStr: string, currentMinutes: number) {
  if (booking.status === "completed" || booking.status === "archived") return false;
  if (booking.booking_date < todayStr) return true;
  if (booking.booking_date > todayStr) return false;
  return timeToMinutes(booking.end_time) <= currentMinutes;
}

function isBookingCurrent(booking: Booking, todayStr: string, currentMinutes: number) {
  if (booking.status === "completed" || booking.status === "archived") return false;
  if (booking.booking_date !== todayStr) return false;

  return (
    timeToMinutes(booking.start_time) <= currentMinutes &&
    timeToMinutes(booking.end_time) > currentMinutes
  );
}

export function BookingAdmin() {
  const t = useTranslations();
  const locale = useLocale();
  const { weekdays, months } = calendarLabels(t);
  const BOOKING_SOURCE_OPTIONS = [
    { value: "phone", stored: ka.phone, label: t("phone") },
    { value: "instagram", stored: ka.instagram, label: t("instagram") },
    { value: "facebook", stored: ka.facebook, label: t("facebook") },
    { value: "other", stored: ka.other, label: t("other") },
  ];
  function sourceName(value?: string | null) {
    if (value === "online" || value === ka.online) return t("online");
    return BOOKING_SOURCE_OPTIONS.find((source) => source.stored === value)?.label || value || t("none");
  }
  const formatDuration = (minutes: number) => durationLabel(t, minutes);
  function getBookingStatusLabel(status?: string | null) {
    if (status === "completed") return t("completed");
    if (status === "archived") return t("archive");
    if (status === "cancelled") return t("cancelled");
    return t("active");
  }

  const router = useRouter();
  const serviceDraft = useServiceDraft();
  const specialistDraft = useSpecialistDraft();
  const [bookings, setBookings] = useState<BookingWithServices[]>([]);
  const [serviceRowsRaw, setAllServices] = useState<AdminService[]>([]);
  const [specialistRowsRaw, setAllSpecialists] = useState<AdminSpecialist[]>([]);
  const [serviceIdsBySpecialistId, setServiceIdsBySpecialistId] = useState<Record<string, string[]>>({});
  const [readErrors, setReadErrors] = useState<Record<string, boolean>>({});
  const refreshBookings = useRef<() => void>(() => {});
  const notifications = useRef<BookingNotificationHandle>(null);
  const allServices = useMemo(() => serviceRowsRaw.map((s) => ({
    ...s, title: translated(locale, s.title, s.title_en),
  })), [serviceRowsRaw, locale]);
  const allSpecialists = useMemo(() => specialistRowsRaw.map((s) => ({
    ...s, name: translated(locale, s.name, s.name_en),
  })), [specialistRowsRaw, locale]);
  const services = useMemo(() => allServices.filter((s) => s.active), [allServices]);
  const specialists = useMemo(() => allSpecialists.filter((s) => s.active), [allSpecialists]);
  const bookingServicesByBookingId = useMemo(() => {
    const catalog = new Map(allServices.map((service) => [service.id, service]));
    const groups: Record<string, AdminService[]> = {};
    for (const booking of bookings) {
      groups[booking.id] = [...booking.booking_services]
        .sort((a, b) => a.sort_order - b.sort_order)
        .flatMap(({ service_id }) => catalog.get(service_id) ?? []);
    }
    return groups;
  }, [allServices, bookings]);
  const [workingDaysBySpecialist, setWorkingDaysBySpecialist] =
    useState<WorkingDaysBySpecialist>({});
  const [timeOffBySpecialist, setTimeOffBySpecialist] =
    useState<TimeOffBySpecialist>({});
  const [selectedServiceIds, setSelectedServiceIds] = useState<string[]>([]);
  const [selectedSpecialistId, setSelectedSpecialistId] = useState("");
  const [overviewSpecialistId, setOverviewSpecialistId] = useState("");
  const [clientName, setClientName] = useState("");
  const [clientPhone, setClientPhone] = useState("");
  const [bookingSource, setBookingSource] = useState("phone");
  const [customBookingSource, setCustomBookingSource] = useState("");
  const [formMonthDate, setFormMonthDate] = useState(new Date());
  const [selectedDateStr, setSelectedDateStr] = useState("");
  const [selectedSlot, setSelectedSlot] = useState<AvailableSlot | null>(null);
  const [loading, setLoading] = useState(false);
  const [editingBooking, setEditingBooking] = useState<Booking | null>(null);
  const [scheduleMonthDate, setScheduleMonthDate] = useState(new Date());
  const [selectedScheduleDateStr, setSelectedScheduleDateStr] = useState(() =>
    formatDateString(new Date())
  );
  const [openBookingMenuId, setOpenBookingMenuId] = useState<string | null>(null);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [archiveSearch, setArchiveSearch] = useState("");
  const [archivePage, setArchivePage] = useState(1);
  const [activeAdminSection, setActiveAdminSection] = useState<
    "booking" | "service" | "specialist" | "archive"
  >(
    "booking"
  );

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    showToast(t("youHaveSignedOut"), "success");
    router.replace("/admin/login");
  };

  const now = useBookingClock();
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const todayStr = formatDateString(today);
  const currentMinutes = now.getHours() * 60 + now.getMinutes();

  const maxDate = new Date();
  maxDate.setMonth(maxDate.getMonth() + 2);

  const selectedServices = services.filter((service) =>
    selectedServiceIds.includes(service.id)
  );
  const selectedService = selectedServices[0];
  const selectedDuration = selectedServices.reduce(
    (sum, service) => sum + service.duration_minutes,
    0
  );
  const activeBookings = useMemo(
    () =>
      bookings.filter(
        (booking) => booking.status !== "completed" && booking.status !== "archived"
      ),
    [bookings]
  );
  const completedBookings = useMemo(
    () =>
      bookings
        .filter(
          (booking) => booking.status === "completed" || booking.status === "archived"
        )
        .sort((first, second) => {
          const firstKey = `${first.booking_date} ${first.start_time}`;
          const secondKey = `${second.booking_date} ${second.start_time}`;
          return secondKey.localeCompare(firstKey);
        }),
    [bookings]
  );
  const filteredCompletedBookings = useMemo(() => {
    const query = archiveSearch.trim().toLowerCase();
    if (!query) return completedBookings;

    return completedBookings.filter((booking) => {
      const bookingServices = bookingServicesByBookingId[booking.id] || [];
      const specialistName =
        specialists.find((specialist) => specialist.id === booking.specialist_id)?.name ||
        "";
      const searchableText = [
        booking.booking_date,
        booking.start_time,
        booking.end_time,
        booking.client_name,
        booking.client_phone,
        booking.booking_source,
        specialistName,
        ...bookingServices.map((service) => service.title),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      return searchableText.includes(query);
    });
  }, [
    archiveSearch,
    bookingServicesByBookingId,
    completedBookings,
    specialists,
  ]);
  const archivePageCount = Math.max(
    1,
    Math.ceil(filteredCompletedBookings.length / ARCHIVE_PAGE_SIZE)
  );
  const currentArchivePage = Math.min(archivePage, archivePageCount);
  const paginatedCompletedBookings = filteredCompletedBookings.slice(
    (currentArchivePage - 1) * ARCHIVE_PAGE_SIZE,
    currentArchivePage * ARCHIVE_PAGE_SIZE
  );

  useEffect(() => {
    // A single snapshot prevents booking rows and their links drifting apart.
    const trackBookings = createBookingTracker();
    const bookingRows = createRefresh(async (signal) => {
      const { data, count } = await supabase.from("bookings")
        .select("id, client_name, client_phone, booking_date, start_time, end_time, service_id, specialist_id, booking_source, status, completed_at, archived_at, booking_services(service_id, sort_order)", { count: "exact" })
        .order("booking_date").order("start_time").abortSignal(signal).throwOnError();
      return () => {
        const snapshot = data as BookingWithServices[];
        setBookings(snapshot);
        const changes = trackBookings(snapshot, count);
        if (changes.length) notifications.current?.show(changes);
      };
    });
    refreshBookings.current = bookingRows;

    const failed = (key: string) => () => setReadErrors((prev) => ({ ...prev, [key]: true }));
    const recovered = (key: string) =>
      setReadErrors((prev) => prev[key] === false ? prev : { ...prev, [key]: false });

    const serviceRows = createRefresh(async (signal) => {
      const { data } = await supabase.from("services")
        .select("id, title, title_en, description, description_en, price, duration_minutes, active, sort_order")
        .order("sort_order").abortSignal(signal).throwOnError();
      return () => {
        recovered("services");
        setAllServices(data);
        const first = data.find((item) => item.active);
        setSelectedServiceIds((ids) => ids.length || !first ? ids : [first.id]);
      };
    }, failed("services"));

    const specialistRows = createRefresh(async (signal) => {
      const { data } = await supabase.from("specialists")
        .select("id, name, name_en, active, sort_order").order("sort_order").abortSignal(signal).throwOnError();
      return () => {
        recovered("specialists");
        setAllSpecialists(data);
        setSelectedSpecialistId((id) => id || data.find((item) => item.active)?.id || "");
      };
    }, failed("specialists"));

    const links = createRefresh(async (signal) => {
      const { data } = await supabase.from("specialist_services")
        .select("specialist_id, service_id").abortSignal(signal).throwOnError();
      const groups: Record<string, string[]> = {};
      for (const row of data) (groups[row.specialist_id] ??= []).push(row.service_id);
      return () => {
        recovered("links");
        setServiceIdsBySpecialistId(groups);
      };
    }, failed("links"));

    const days = createRefresh(async (signal) => {
      const { data, count } = await supabase.from("specialist_working_days")
        .select("specialist_id, weekday", { count: "exact" }).abortSignal(signal).throwOnError();
      if (count !== data.length || data.some((row) => !row.specialist_id ||
        !Number.isInteger(row.weekday) || row.weekday < 0 || row.weekday > 6)) {
        throw new Error("Incomplete working days");
      }
      const groups: WorkingDaysBySpecialist = {};
      for (const row of data) (groups[row.specialist_id] ??= []).push(row.weekday);
      return () => {
        recovered("days");
        setWorkingDaysBySpecialist(groups);
      };
    }, failed("days"));

    const timeOff = createRefresh(async (signal) => {
      const { data, count } = await supabase.from("specialist_time_off")
        .select("id, specialist_id, start_date, end_date, reason", { count: "exact" }).order("start_date")
        .abortSignal(signal).throwOnError();
      if (count !== data.length || data.some((row) => !row.specialist_id ||
        !row.start_date || !row.end_date || row.start_date > row.end_date)) {
        throw new Error("Incomplete time off");
      }
      const groups: TimeOffBySpecialist = {};
      for (const row of data as SpecialistTimeOff[]) (groups[row.specialist_id] ??= []).push(row);
      return () => {
        recovered("timeOff");
        setTimeOffBySpecialist(groups);
      };
    }, failed("timeOff"));

    const queries = [bookingRows, serviceRows, specialistRows, links, days, timeOff];
    const stop = watchBookingChannel(supabase, "admin-bookings", (channel) => channel
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "availability_changes", filter: "kind=eq.bookings" }, bookingRows)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "availability_changes", filter: "kind=eq.catalog" },
        () => { serviceRows(); specialistRows(); links(); })
      // Specialist saves replace service links after the catalog update, before working days.
      .on("postgres_changes", { event: "*", schema: "public", table: "specialist_working_days" },
        () => { days(); links(); })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "availability_changes", filter: "kind=eq.time_off" }, timeOff),
      () => queries.forEach((query) => query()),
      () => queries.forEach((query) => query.poll()),
      bookingRows
    );
    return () => {
      stop();
      queries.forEach((query) => query.dispose());
    };
  }, []);

  const bookingsByDate = useMemo(
    () =>
      activeBookings
        .filter(
          (booking) => !overviewSpecialistId || booking.specialist_id === overviewSpecialistId
        )
        .reduce<Record<string, Booking[]>>((groups, booking) => {
          groups[booking.booking_date] = [...(groups[booking.booking_date] || []), booking];
          return groups;
        }, {}),
    [activeBookings, overviewSpecialistId]
  );

  const formBookingsByDate = useMemo(
    () =>
      activeBookings
        .filter(
          (booking) => !selectedSpecialistId || booking.specialist_id === selectedSpecialistId
        )
        .reduce<Record<string, Booking[]>>((groups, booking) => {
          groups[booking.booking_date] = [...(groups[booking.booking_date] || []), booking];
          return groups;
        }, {}),
    [activeBookings, selectedSpecialistId]
  );

  const eligibleSpecialists = specialists.filter((specialist) =>
    selectedServiceIds.every((id) =>
      serviceIdsBySpecialistId[specialist.id]?.includes(id)
    )
  );
  const selectedDateBookings = formBookingsByDate[selectedDateStr] || [];
  // An empty successful schedule is valid. Undefined means the first read is pending.
  const scheduleNotice = readErrors.days || readErrors.timeOff
    ? t("unableToLoadTheSchedule")
    : readErrors.days === undefined || readErrors.timeOff === undefined
    ? t("loadingSchedule")
    : "";

  const combinedNotice = readErrors.specialists
    ? t("unableToLoadSpecialists")
    : readErrors.specialists === undefined
    ? t("loadingSchedule")
    : scheduleNotice;

  function unavailableLabel(id: string, date: Date, day: string) {
    if (!id || !day) return "";
    if (scheduleNotice) return scheduleNotice;
    if (specialistWorksOnDate(id, date, workingDaysBySpecialist, timeOffBySpecialist, day)) return "";
    if (!specialistIsTimeOffOnDate(id, timeOffBySpecialist, day)) return t("dayOff");
    const period = timeOffBySpecialist[id].find(
      (row) => row.start_date <= day && day <= row.end_date
    );
    return period?.reason?.trim() || t("away");
  }

  const formLabel = selectedDateStr && unavailableLabel(
    selectedSpecialistId, parseDateString(selectedDateStr), selectedDateStr
  );
  const selectedDateSpecialistAvailable =
    eligibleSpecialists.some((specialist) => specialist.id === selectedSpecialistId) &&
    !!selectedDateStr && !formLabel;
  const selectedDayBookings = bookingsByDate[selectedScheduleDateStr] || [];
  const selectedDayOverdueBookings = selectedDayBookings.filter((booking) =>
    isBookingOverdue(booking, todayStr, currentMinutes)
  );
  const scheduleLabel = unavailableLabel(
    overviewSpecialistId, parseDateString(selectedScheduleDateStr), selectedScheduleDateStr
  );
  const selectedScheduleSpecialistAvailable = !!overviewSpecialistId && !scheduleLabel;
  const availableFormSlots =
    selectedDateStr && selectedDuration && selectedDateSpecialistAvailable
      ? getAvailableSlots(
          selectedDateBookings,
          selectedDuration,
          editingBooking?.id,
          selectedDateStr
        )
      : [];
  const selectedDayFreeSlots =
    selectedDuration && eligibleSpecialists.some((s) => s.id === overviewSpecialistId) && selectedScheduleSpecialistAvailable
    ? getAvailableSlots(
        selectedDayBookings,
        selectedDuration,
        undefined,
        selectedScheduleDateStr
      )
    : [];
  const selectedDayFreeGaps = overviewSpecialistId && selectedScheduleSpecialistAvailable
    ? getAvailableGaps(selectedDayBookings, undefined, selectedScheduleDateStr)
    : [];
  const selectedDayWorkdayIsOver =
    selectedScheduleDateStr === todayStr && currentMinutes >= BUSINESS_END_MINUTES;
  const todayBookingsCount = bookingsByDate[todayStr]?.length || 0;
  const upcomingBookingsCount = bookings.filter(
    (booking) =>
      (!overviewSpecialistId || booking.specialist_id === overviewSpecialistId) &&
      booking.booking_date >= todayStr &&
      booking.status !== "completed" &&
      booking.status !== "archived"
  ).length;

  const handleMonthChange = (direction: "next" | "prev") => {
    const newDate = new Date(formMonthDate);
    newDate.setMonth(newDate.getMonth() + (direction === "next" ? 1 : -1));

    if (
      newDate >= new Date(today.getFullYear(), today.getMonth(), 1) &&
      newDate <= maxDate
    ) {
      setFormMonthDate(newDate);
    }
  };

  const handleScheduleMonthChange = (direction: "next" | "prev") => {
    const newDate = new Date(scheduleMonthDate);
    newDate.setMonth(newDate.getMonth() + (direction === "next" ? 1 : -1));
    setScheduleMonthDate(newDate);
  };

  const resetForm = () => {
    setEditingBooking(null);
    setClientName("");
    setClientPhone("");
    setBookingSource("phone");
    setCustomBookingSource("");
    setSelectedDateStr("");
    setSelectedSlot(null);
  };

  const toggleService = (id: string) => {
    setSelectedServiceIds((current) => {
      const exists = current.includes(id);
      if (exists && current.length === 1) return current;
      return exists ? current.filter((item) => item !== id) : [...current, id];
    });
    setSelectedSlot(null);
  };

  const selectOnlyService = (id: string) => {
    setSelectedServiceIds([id]);
    setSelectedSlot(null);
  };

  const handleAdminSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (
      !selectedDateStr ||
      !selectedSlot ||
      !clientName ||
      !clientPhone ||
      !selectedService ||
      !selectedSpecialistId
    ) {
      return;
    }

    const sourceLabel =
      bookingSource === "other"
        ? customBookingSource.trim()
        : BOOKING_SOURCE_OPTIONS.find((source) => source.value === bookingSource)?.stored;
    const normalizedSource = sourceLabel || ka.phone;

    setLoading(true);

    const isSelectedSlotAvailable = availableFormSlots.some(
      (slot) => slot.start === selectedSlot.start && slot.end === selectedSlot.end
    );

    if (!isSelectedSlotAvailable) {
      setLoading(false);
      showToast(t("slotUnavailable"), "error");
      setSelectedSlot(null);
      return;
    }

    const { error } = await supabase.rpc("save_admin_booking", {
      p_service_id: selectedService.id,
      p_specialist_id: selectedSpecialistId,
      p_client_name: clientName.toUpperCase().startsWith("[OFFLINE]")
        ? clientName.toUpperCase()
        : `[OFFLINE] ${clientName.toUpperCase()}`,
      p_client_phone: clientPhone,
      p_booking_source: normalizedSource,
      p_booking_date: selectedDateStr,
      p_start_time: selectedSlot.start,
      p_end_time: selectedSlot.end,
      p_service_ids: selectedServiceIds,
      p_booking_id: editingBooking?.id ?? null,
    });

    setLoading(false);

    if (error) {
      showToast(getBookingErrorMessage(t, error), "error");
      if (error.code === "23P01") {
        setSelectedSlot(null);
        refreshBookings.current();
        return;
      }
      if (
        error.message.includes("specialist is unavailable on this date") ||
        error.message.includes("specialist is not working on this weekday")
      ) {
        setSelectedSlot(null);
      }
      return;
    }

    refreshBookings.current();
    if (editingBooking) showToast(t("bookingUpdated"), "success");
    setSelectedScheduleDateStr(selectedDateStr);
    setScheduleMonthDate(new Date(selectedDateStr));
    resetForm();
  };

  const startEdit = (booking: Booking) => {
    const bookingDate = new Date(booking.booking_date);
    const matchedSource = BOOKING_SOURCE_OPTIONS.find(
      (source) => source.stored === booking.booking_source
    );
    const bookingServices = bookingServicesByBookingId[booking.id] || [];

    setEditingBooking(booking);
    setClientName(booking.client_name);
    setClientPhone(booking.client_phone);
    setSelectedServiceIds(
      bookingServices.length
        ? bookingServices.map((service) => service.id)
        : booking.service_id
          ? [booking.service_id]
          : services[0]?.id
            ? [services[0].id]
            : []
    );
    setSelectedSpecialistId(booking.specialist_id || specialists[0]?.id || "");
    setBookingSource(matchedSource?.value || (booking.booking_source ? "other" : "phone"));
    setCustomBookingSource(matchedSource ? "" : booking.booking_source || "");
    setSelectedDateStr(booking.booking_date);
    setSelectedSlot({
      start: booking.start_time.substring(0, 5),
      end: booking.end_time.substring(0, 5),
    });
    setFormMonthDate(bookingDate);
    setSelectedScheduleDateStr(booking.booking_date);
    setScheduleMonthDate(bookingDate);
    setOpenBookingMenuId(null);
  };

  const handleComplete = async (id: string) => {
    if (!confirm(t("markThisBookingAsCompleted"))) return;
    setOpenBookingMenuId(null);

    const completedAt = new Date().toISOString();
    const { data, error } = await supabase
      .from("bookings")
      .update({
        status: "completed",
        completed_at: completedAt,
        archived_at: completedAt,
      })
      .eq("id", id)
      .select("id")
      .single();

    if (error) {
      showToast(
        t("couldNotArchiveTheBooking"),
        "error"
      );
      return;
    }

    if (!data?.id) {
      showToast(t("couldNotArchiveTheBooking"), "error");
      return;
    }

    refreshBookings.current();
    if (editingBooking?.id === id) resetForm();
    showToast(t("bookingMarkedAsCompleted"), "success");
  };

  const handleDelete = async (id: string) => {
    if (!confirm(t("deleteThisBooking"))) return;
    setOpenBookingMenuId(null);

    const { data, error } = await supabase
      .from("bookings")
      .delete()
      .eq("id", id)
      .select("id");

    if (error) {
      showToast(t("requestFailed"), "error");
      return;
    }

    if (!data?.length) {
      showToast(
        t("bookingDeleteFailed"),
        "error"
      );
      return;
    }

    refreshBookings.current();
    if (editingBooking?.id === id) resetForm();
    if (bookings.find((booking) => booking.id === id)?.status !== "scheduled") {
      showToast(t("bookingDeleted"), "success");
    }
  };

  const exportBookingsToCsv = () => {
    if (!bookings.length) {
      showToast(t("thereAreNoBookingsToExport"), "info");
      return;
    }

    const sortedBookings = [...bookings].sort((first, second) =>
      `${first.booking_date} ${first.start_time}`.localeCompare(
        `${second.booking_date} ${second.start_time}`
      )
    );

    const header = [
      t("date"),
      t("start"),
      t("end"),
      t("client"),
      t("phone"),
      t("specialist"),
      t("services"),
      t("totalDuration"),
      t("source"),
      t("status"),
      t("completedAt"),
      t("archivedAt"),
    ];

    const rows = sortedBookings.map((booking) => {
      const linkedServices = bookingServicesByBookingId[booking.id] || [];
      const fallbackService = services.find(
        (service) => service.id === booking.service_id
      );
      const bookingServices = linkedServices.length
        ? linkedServices
        : fallbackService
          ? [fallbackService]
          : [];
      const totalDuration = bookingServices.reduce(
        (sum, service) => sum + service.duration_minutes,
        0
      );
      const specialistName =
        specialists.find((specialist) => specialist.id === booking.specialist_id)
          ?.name || t("noSpecialist");

      return [
        booking.booking_date,
        booking.start_time.substring(0, 5),
        booking.end_time.substring(0, 5),
        booking.client_name,
        booking.client_phone,
        specialistName,
        bookingServices.map((service) => service.title).join(", ") ||
          t("noServiceSelected"),
        totalDuration ? formatDuration(totalDuration) : "",
        sourceName(booking.booking_source),
        getBookingStatusLabel(booking.status),
        booking.completed_at || "",
        booking.archived_at || "",
      ];
    });

    const csv = [header, ...rows]
      .map((row) => row.map(escapeCsvCell).join(","))
      .join("\r\n");
    const blob = new Blob(["\ufeff", csv], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = `bookings-${formatDateString(new Date())}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showToast(t("csvDownloaded"), "success");
  };

  const formCalendarDays = getDaysInMonth(formMonthDate);
  const scheduleCalendarDays = getDaysInMonth(scheduleMonthDate);
  const totalBusinessMinutes = BUSINESS_END_MINUTES - BUSINESS_START_MINUTES;

  const adminSections = [
    { id: "booking" as const, label: t("bookings") },
    { id: "service" as const, label: t("services") },
    { id: "specialist" as const, label: t("specialists") },
  ];

  return (
    <main className="min-h-screen w-full bg-[#eef2ea] text-[#151716]">
      <div className="min-h-screen">
        <header className="sticky top-0 z-40 border-b border-[#c9d2c3] bg-white/95 px-3 py-3 shadow-[0_10px_35px_rgba(21,23,22,0.04)] backdrop-blur md:px-5 lg:px-8">
          <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-1 sm:gap-3">
            <div className="flex min-w-0 items-center gap-2">
              <StudioLogo compact />
              <h1 className="truncate text-lg font-black uppercase tracking-normal sm:text-2xl">
                {t("admin")}
              </h1>
            </div>

            <div className="flex shrink-0 justify-end">
              <LanguageSwitcher />
              <BookingNotifications ref={notifications} services={allServices} specialists={allSpecialists} />
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setProfileMenuOpen((current) => !current)}
                  className="flex min-h-10 items-center justify-center gap-2 border border-[#dfe6d8] px-3 py-2 text-[10px] font-black uppercase tracking-[0.14em] text-[#586256] transition-colors hover:border-[#151716] hover:text-[#151716] sm:px-4"
                  aria-expanded={profileMenuOpen}
                  aria-label={t("adminMenu")}
                >
                  <span className="grid h-7 w-7 place-items-center rounded-full bg-[#151716] text-xs text-white">
                    {t("a")}
                  </span>
                  {t("menu")}
                </button>

                {profileMenuOpen ? (
                  <div className="absolute right-0 top-12 z-50 w-56 border border-[#dfe6d8] bg-white p-1 shadow-[0_18px_45px_rgba(21,23,22,0.16)]">
                    {adminSections.map((section) => {
                      const isActive = activeAdminSection === section.id;

                      return (
                        <button
                          key={section.id}
                          type="button"
                          onClick={() => {
                            setActiveAdminSection(section.id);
                            setProfileMenuOpen(false);
                          }}
                          className={`block w-full px-3 py-3 text-left text-[10px] font-black uppercase tracking-[0.14em] transition-colors ${
                            isActive
                              ? "bg-[#151716] text-white"
                              : "text-[#151716] hover:bg-[#f2f5ee]"
                          }`}
                        >
                          {section.label}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => {
                        setActiveAdminSection("archive");
                        setProfileMenuOpen(false);
                      }}
                      className={`block w-full px-3 py-3 text-left text-[10px] font-black uppercase tracking-[0.14em] transition-colors ${
                        activeAdminSection === "archive"
                          ? "bg-[#151716] text-white"
                          : "text-[#151716] hover:bg-[#f2f5ee]"
                      }`}
                    >
                      {t("completed")}
                    </button>
                    <button
                      type="button"
                      aria-haspopup="dialog"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        setPasswordOpen(true);
                      }}
                      className="block w-full px-3 py-3 text-left text-[10px] font-black uppercase tracking-[0.14em] text-[#151716] hover:bg-[#f2f5ee]"
                    >
                      {t("changePassword")}
                    </button>
                    <Link
                      href="/"
                      prefetch={false}
                      className="block px-3 py-3 text-[10px] font-black uppercase tracking-[0.14em] text-[#586256] transition-colors hover:bg-[#f2f5ee] hover:text-[#151716]"
                    >
                      {t("home")}
                    </Link>
                    <button
                      type="button"
                      onClick={handleSignOut}
                      className="block w-full px-3 py-3 text-left text-[10px] font-black uppercase tracking-[0.14em] text-red-600 transition-colors hover:bg-red-50"
                    >
                      {t("signOut")}
                    </button>
                  </div>
                ) : null}
              </div>
            </div>

          </div>
          <div
            id="admin-toasts"
            className="pointer-events-none absolute top-full right-4 z-10 mt-3 grid max-h-[calc(100dvh-100%-2rem)] w-[calc(100%-2rem)] max-w-sm gap-2 overflow-y-auto overscroll-contain sm:right-6"
          />
        </header>
        {passwordOpen && <ChangePasswordDialog onClose={() => setPasswordOpen(false)} />}

        <div className="mx-auto min-w-0 max-w-[1600px] p-3 sm:p-5 md:p-6 lg:p-8">
          <div className="mb-5 flex flex-col gap-3 border-b border-[#c9d2c3] pb-4 sm:mb-8 sm:flex-row sm:items-end sm:justify-between sm:pb-6">
            <div>
              <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.35em] text-[#7b8a67]">
                {t("management")}
              </p>
              <h2 className="text-2xl font-black uppercase tracking-normal md:text-4xl">
                {activeAdminSection === "booking"
                  ? t("bookings")
                  : activeAdminSection === "service"
                    ? t("services")
                    : activeAdminSection === "specialist"
                      ? t("specialists")
                      : t("completed")}
              </h2>
            </div>
            <div className="flex flex-col gap-2 sm:items-end">
              <p className="text-xs font-bold tracking-widest text-[#7b8a67]">
                {activeAdminSection === "archive"
                  ? t("completedCount", { count: completedBookings.length })
                  : t("activeCount", { count: activeBookings.length })}
              </p>
              {activeAdminSection === "booking" || activeAdminSection === "archive" ? (
                <button
                  type="button"
                  onClick={exportBookingsToCsv}
                  className="border border-[#151716] px-4 py-2.5 text-[10px] font-black uppercase tracking-[0.14em] text-[#151716] transition-colors hover:bg-[#151716] hover:text-white"
                >
                  {t("downloadForExcel")}
                </button>
              ) : null}
            </div>
          </div>

          {activeAdminSection === "service" && (
            <ServiceAdmin services={serviceRowsRaw} draft={serviceDraft}
              loadError={readErrors.services ? t("couldNotLoadServices") : ""} />
          )}

          {activeAdminSection === "specialist" && (
            <SpecialistAdmin
              draft={specialistDraft}
              specialists={specialistRowsRaw}
              services={services}
              serviceIdsBySpecialistId={serviceIdsBySpecialistId}
              workingDaysBySpecialist={workingDaysBySpecialist}
              timeOffBySpecialist={timeOffBySpecialist}
              loadError={Object.values(readErrors).some(Boolean) ? t("couldNotLoadSpecialists") : ""}
            />
          )}

          <div className={activeAdminSection === "archive" ? "block" : "hidden"}>
            <section className="border border-[#c9d2c3] bg-white p-4 shadow-[0_15px_40px_rgba(21,23,22,0.02)] sm:p-6">
              <div className="mb-6 flex flex-col gap-3 border-b border-[#c9d2c3] pb-5 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <p className="mb-1 text-[10px] font-bold uppercase tracking-[0.3em] text-[#7b8a67]">
                    {t("archive")}
                  </p>
                  <h2 className="text-2xl font-black tracking-normal">
                    {t("completedBookings")}
                  </h2>
                </div>
                <p className="text-xs font-bold text-[#586256]">
                  {filteredCompletedBookings.length} / {completedBookings.length} {t("records")}
                </p>
              </div>

              <div className="mb-4 grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
                <label className="border-b border-[#c9d2c3] pb-2">
                  <span className="mb-1 block text-[9px] font-bold uppercase tracking-[0.24em] text-[#7b8a67]">
                    {t("search")}
                  </span>
                  <input
                    type="search"
                    value={archiveSearch}
                    onChange={(event) => {
                      setArchiveSearch(event.target.value);
                      setArchivePage(1);
                    }}
                    placeholder={t("archiveSearchPlaceholder")}
                    className="w-full bg-transparent text-sm font-bold text-[#151716] placeholder:text-[#9aa697] focus:outline-none"
                  />
                </label>
                {archiveSearch ? (
                  <button
                    type="button"
                    onClick={() => {
                      setArchiveSearch("");
                      setArchivePage(1);
                    }}
                    className="border border-[#dfe6d8] px-4 py-2.5 text-[10px] font-black uppercase tracking-[0.14em] text-[#586256] transition-colors hover:border-[#151716] hover:text-[#151716]"
                  >
                    {t("clear")}
                  </button>
                ) : null}
              </div>

              {completedBookings.length ? (
                filteredCompletedBookings.length ? (
                <>
                  <div className="grid gap-2">
                  {paginatedCompletedBookings.map((booking) => {
                    const linkedServices = bookingServicesByBookingId[booking.id] || [];
                    const fallbackService = services.find(
                      (service) => service.id === booking.service_id
                    );
                    const bookingServices = linkedServices.length
                      ? linkedServices
                      : fallbackService
                        ? [fallbackService]
                        : [];
                    const specialistName =
                      specialists.find(
                        (specialist) => specialist.id === booking.specialist_id
                      )?.name || t("noSpecialist");

                    return (
                      <div
                        key={booking.id}
                        className="grid gap-3 border border-[#d9ead0] bg-[#f2f8ed] p-3 sm:grid-cols-[150px_1fr_auto] sm:items-start"
                      >
                        <div>
                          <p className="text-sm font-black text-green-900">
                            {displayDate(booking.booking_date, t)}
                          </p>
                          <p className="mt-1 text-xs font-bold text-green-900/70">
                            {booking.start_time.substring(0, 5)} -{" "}
                            {booking.end_time.substring(0, 5)}
                          </p>
                          <p className="mt-2 inline-block bg-green-800 px-2 py-1 text-[9px] font-black uppercase tracking-[0.14em] text-white">
                            {getBookingStatusLabel(booking.status)}
                          </p>
                        </div>

                        <div className="min-w-0">
                          <div className="grid gap-1 text-xs font-semibold text-green-900/75 sm:grid-cols-2">
                            <span className="font-black text-green-950">
                              {booking.client_name}
                            </span>
                            <span>{booking.client_phone}</span>
                            <span>{specialistName}</span>
                            <span>{sourceName(booking.booking_source)}</span>
                          </div>
                          <div className="mt-3 flex flex-wrap gap-1.5">
                            {bookingServices.length ? (
                              bookingServices.map((service) => (
                                <span
                                  key={`${booking.id}-${service.id}`}
                                  className="border border-[#c8dec0] bg-white px-2 py-1 text-[10px] font-black text-green-900"
                                >
                                  {service.title} · {formatDuration(service.duration_minutes)}
                                </span>
                              ))
                            ) : (
                              <span className="border border-[#c8dec0] bg-white px-2 py-1 text-[10px] font-black text-green-900/70">
                                {t("noServiceSelected")}
                              </span>
                            )}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleDelete(booking.id)}
                          className="flex items-center justify-center gap-2 border border-transparent px-3 py-2 text-[10px] font-black uppercase tracking-[0.14em] text-red-600 transition-colors hover:border-red-200 hover:bg-red-50 sm:justify-start"
                        >
                          <TrashIcon />
                          {t("delete")}
                        </button>
                      </div>
                    );
                  })}
                  </div>

                  <div className="mt-5 flex flex-col gap-3 border-t border-[#dfe6d8] pt-4 sm:flex-row sm:items-center sm:justify-between">
                    <p className="text-xs font-bold text-[#586256]">
                      {t("page")} {currentArchivePage} / {archivePageCount}
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={currentArchivePage === 1}
                        onClick={() =>
                          setArchivePage((current) => Math.max(1, current - 1))
                        }
                        className="border border-[#dfe6d8] px-4 py-2.5 text-[10px] font-black uppercase tracking-[0.14em] text-[#586256] transition-colors hover:border-[#151716] hover:text-[#151716] disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {t("previous")}
                      </button>
                      <button
                        type="button"
                        disabled={currentArchivePage === archivePageCount}
                        onClick={() =>
                          setArchivePage((current) =>
                            Math.min(archivePageCount, current + 1)
                          )
                        }
                        className="border border-[#dfe6d8] px-4 py-2.5 text-[10px] font-black uppercase tracking-[0.14em] text-[#586256] transition-colors hover:border-[#151716] hover:text-[#151716] disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {t("next")}
                      </button>
                    </div>
                  </div>
                </>
                ) : (
                  <p className="border border-[#d9ead0] bg-[#f2f8ed] p-4 text-sm font-semibold text-green-800">
                    {t("noMatchingRecords")}
                  </p>
                )
              ) : (
                <p className="border border-[#d9ead0] bg-[#f2f8ed] p-4 text-sm font-semibold text-green-800">
                  {t("noCompletedBookingsYet")}
                </p>
              )}
            </section>
          </div>

          <div className={activeAdminSection === "booking" ? "block" : "hidden"}>
      <div className="flex w-full flex-col items-start gap-5 2xl:flex-row 2xl:gap-8">
        <div className="w-full shrink-0 border border-[#c9d2c3] bg-white p-4 shadow-[0_15px_40px_rgba(21,23,22,0.02)] sm:p-6 2xl:w-[420px]">
          <div className="mb-6">
            <p className="mb-1 text-[9px] font-bold uppercase tracking-[0.3em] text-[#7b8a67]">
              {editingBooking ? t("edit") : t("manualEntry")}
            </p>
            <h2 className="text-xl font-black uppercase tracking-normal">
              {editingBooking ? t("editBooking") : t("addBookingManually")}
            </h2>
          </div>

          <form onSubmit={handleAdminSubmit} className="space-y-5">
            <div>
              <span className="mb-2 block text-[9px] font-bold uppercase tracking-[0.2em] text-[#7b8a67]">
                {t("services")}
              </span>
              <div className="grid max-h-44 gap-2 overflow-y-auto pr-1">
                {services.map((service) => {
                  const isSelected = selectedServiceIds.includes(service.id);

                  return (
                    <div key={service.id} className="grid grid-cols-[1fr_auto] gap-2">
                      <button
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
                      <button
                        type="button"
                        onClick={() => selectOnlyService(service.id)}
                        className="border border-[#dfe6d8] px-3 text-[9px] font-black uppercase tracking-[0.16em] text-[#586256] transition-colors hover:border-[#151716] hover:text-[#151716]"
                      >
                        {t("only")}
                      </button>
                    </div>
                  );
                })}
              </div>
              <p className="mt-2 text-[10px] font-bold text-[#586256]">
                {t("totalDurationLabel")} {formatDuration(selectedDuration || SLOT_STEP_MINUTES)}
              </p>
            </div>

            <label className="block border-b border-[#c9d2c3] pb-1.5 focus-within:border-[#151716]">
              <span className="mb-0.5 block text-[9px] font-bold uppercase tracking-[0.2em] text-[#7b8a67]">
                {t("specialist")}
              </span>
              <select
                required
                value={eligibleSpecialists.some((s) => s.id === selectedSpecialistId) ? selectedSpecialistId : ""}
                onChange={(event) => {
                  setSelectedSpecialistId(event.target.value);
                  setSelectedSlot(null);
                }}
                className="w-full bg-transparent text-sm font-bold text-[#151716] focus:outline-none"
              >
                <option value="">{t("chooseASpecialist")}</option>
                {eligibleSpecialists.map((specialist) => (
                  <option key={specialist.id} value={specialist.id}>
                    {specialist.name}
                  </option>
                ))}
              </select>
            </label>

            <div className="grid grid-cols-2 gap-4">
              <label className="border-b border-[#c9d2c3] pb-1.5 focus-within:border-[#151716]">
                <span className="mb-0.5 block text-[9px] font-bold uppercase tracking-[0.2em] text-[#7b8a67]">
                  {t("clientName")}
                </span>
                <input
                  type="text"
                  required
                  value={clientName}
                  onChange={(event) => setClientName(event.target.value)}
                  placeholder="NINO K."
                  className="w-full bg-transparent text-sm font-bold uppercase placeholder-[#c9d2c3]/50 focus:outline-none"
                />
              </label>

              <label className="border-b border-[#c9d2c3] pb-1.5 focus-within:border-[#151716]">
                <span className="mb-0.5 block text-[9px] font-bold uppercase tracking-[0.2em] text-[#7b8a67]">
                  {t("phone")}
                </span>
                <input
                  type="tel"
                  required
                  value={clientPhone}
                  onChange={(event) => setClientPhone(event.target.value)}
                  placeholder="599 XXXXXX"
                  className="w-full bg-transparent text-sm font-bold tracking-wider placeholder-[#c9d2c3]/50 focus:outline-none"
                />
              </label>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="border-b border-[#c9d2c3] pb-1.5 focus-within:border-[#151716]">
                <span className="mb-0.5 block text-[9px] font-bold uppercase tracking-[0.2em] text-[#7b8a67]">
                  {t("bookingSource")}
                </span>
                <select
                  value={bookingSource}
                  onChange={(event) => setBookingSource(event.target.value)}
                  className="w-full bg-transparent text-sm font-bold text-[#151716] focus:outline-none"
                >
                  {BOOKING_SOURCE_OPTIONS.map((source) => (
                    <option key={source.value} value={source.value}>
                      {source.label}
                    </option>
                  ))}
                </select>
              </label>

              {bookingSource === "other" && (
                <label className="border-b border-[#c9d2c3] pb-1.5 focus-within:border-[#151716]">
                  <span className="mb-0.5 block text-[9px] font-bold uppercase tracking-[0.2em] text-[#7b8a67]">
                    {t("otherSource")}
                  </span>
                  <input
                    type="text"
                    required
                    value={customBookingSource}
                    onChange={(event) => setCustomBookingSource(event.target.value)}
                    placeholder="WhatsApp"
                    className="w-full bg-transparent text-sm font-bold uppercase tracking-wide placeholder-[#c9d2c3]/50 focus:outline-none"
                  />
                </label>
              )}
            </div>

            <div className="border-t border-[#c9d2c3]/30 pt-2">
              <div className="mb-4 flex items-center justify-between border-b border-[#c9d2c3]/60 pb-2">
                <h3 className="text-sm font-black uppercase tracking-wider text-[#151716]">
                  {months[formMonthDate.getMonth()]}
                </h3>
                <div className="flex space-x-3 text-[9px] font-bold uppercase tracking-[0.1em] text-[#7b8a67]">
                  <button type="button" onClick={() => handleMonthChange("prev")}>
                    {t("previous")}
                  </button>
                  <button type="button" onClick={() => handleMonthChange("next")}>
                    {t("next")}
                  </button>
                </div>
              </div>

              <div className="mb-2 grid grid-cols-7 text-center text-[8px] font-bold uppercase tracking-wider text-[#7b8a67]/60">
                {weekdays.map((day) => (
                  <div key={day}>{day}</div>
                ))}
              </div>

              <div className="grid grid-cols-7 gap-y-1 text-center">
                {formCalendarDays.map((date, index) => {
                  if (!date) return <div key={`empty-${index}`} className="h-6 w-6" />;

                  const dateStr = formatDateString(date);
                  const isPast = date < today;
                  const isSelected = selectedDateStr === dateStr;
                  const label = unavailableLabel(selectedSpecialistId, date, dateStr);
                  const isDisabled = isPast || !!label;

                  return (
                    <div key={dateStr} className="flex items-center justify-center">
                      <button
                        type="button"
                        disabled={isDisabled}
                        onClick={() => {
                          if (isDisabled) return;
                          setSelectedDateStr(dateStr);
                          setSelectedSlot(null);
                        }}
                        className={`flex h-9 w-9 flex-col items-center justify-center rounded-full text-[11px] font-bold leading-none transition-all ${
                          label && !scheduleNotice
                            ? "cursor-not-allowed bg-red-50 text-red-900"
                            : isDisabled
                            ? "cursor-not-allowed bg-[#f2f5ee] text-[#9aa697]"
                            : isSelected
                            ? "bg-[#151716] text-white"
                            : "text-[#151716] hover:bg-[#151716] hover:text-white"
                        }`}
                        title={label || undefined}
                      >
                        <span className={isDisabled ? "line-through" : ""}>
                          {date.getDate()}
                        </span>
                        {!isPast && label && !scheduleNotice ? (
                          <span className="mt-0.5 text-[6px] font-black uppercase leading-none">
                            {t("off")}
                          </span>
                        ) : null}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            {selectedDateStr && (
              <div className="space-y-1.5 border-t border-[#c9d2c3]/40 pt-3">
                <p className="text-[9px] font-bold uppercase tracking-[0.25em] text-[#7b8a67]">
                  {t("availableTimes")}{formatDuration(selectedDuration || SLOT_STEP_MINUTES)})
                </p>
                <div className="max-h-[180px] space-y-1 overflow-y-auto pr-1">
                  {availableFormSlots.length === 0 ? (
                    <p className="py-3 text-sm font-semibold text-[#586256]">
                      {formLabel || (!selectedDateSpecialistAvailable
                        ? t("specialistUnavailable")
                        : t("serviceTooLong"))}
                    </p>
                  ) : (
                    availableFormSlots.map((slot) => {
                      const isSelected = selectedSlot?.start === slot.start;

                      return (
                        <button
                          key={`${slot.start}-${slot.end}`}
                          type="button"
                          onClick={() => setSelectedSlot(slot)}
                          className={`flex w-full items-center justify-between border-b border-[#c9d2c3]/30 px-2.5 py-2 text-[11px] font-bold uppercase tracking-wider transition-all hover:bg-[#151716]/5 ${
                            isSelected ? "bg-[#151716]/5 font-black text-[#151716]" : ""
                          }`}
                        >
                          <span>
                            {slot.start} - {slot.end}
                          </span>
                          <span className="text-[8px] font-normal tracking-normal opacity-50">
                            {isSelected ? t("selected") : t("available")}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            <div className="flex gap-2 pt-2">
              <button
                type="submit"
                disabled={loading || !selectedSlot || !selectedService || !!formLabel}
                className={`px-4 py-3 text-[10px] font-bold uppercase tracking-[0.25em] text-white transition-colors disabled:bg-[#c9d2c3]/50 ${
                  editingBooking
                    ? "flex-1 bg-[#151716] hover:bg-[#2f3430]"
                    : "w-full bg-[#151716] hover:bg-[#2f3430]"
                }`}
              >
                {loading ? t("processing") : editingBooking ? t("update") : t("saveBooking")}
              </button>

              {editingBooking && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="border border-[#151716] px-5 py-3 text-[10px] font-bold uppercase tracking-[0.25em] text-[#151716] transition-colors hover:bg-gray-100"
                >
                  {t("cancel")}
                </button>
              )}
            </div>
          </form>
        </div>

        <div className="w-full min-w-0 flex-1 space-y-5">
            <section className="border border-[#dfe6d8] bg-white p-3 shadow-[0_12px_35px_rgba(21,23,22,0.035)] sm:p-5">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <p className="mb-1 text-[10px] font-bold uppercase tracking-[0.22em] text-[#7b8a67]">
                  {t("calendar")}
                </p>
                <h2 className="text-xl font-black tracking-tight sm:text-2xl">{t("bookingOverview")}</h2>
              </div>

              <div className="grid gap-2 sm:grid-cols-[220px_auto_auto] sm:gap-3">
                <label className="bg-[#f2f5ee] px-3 py-2 sm:px-4 sm:py-3">
                  <span className="text-[10px] font-bold text-[#7b8a67]">
                    {t("specialist")}
                  </span>
                  <select
                    value={overviewSpecialistId}
                    onChange={(event) => {
                      const nextSpecialistId = event.target.value;
                      setOverviewSpecialistId(nextSpecialistId);
                      if (nextSpecialistId) {
                        setSelectedSpecialistId(nextSpecialistId);
                        setSelectedSlot(null);
                      }
                    }}
                    className="mt-1 w-full bg-transparent text-sm font-black text-[#151716] focus:outline-none"
                  >
                    <option value="">{t("allSpecialists")}</option>
                    {specialists.map((specialist) => (
                      <option key={specialist.id} value={specialist.id}>
                        {specialist.name}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="bg-[#f2f5ee] px-3 py-2 sm:px-4 sm:py-3">
                  <p className="text-[10px] font-bold text-[#7b8a67]">{t("today")}</p>
                  <p className="mt-1 text-xl font-black sm:text-2xl">{todayBookingsCount}</p>
                </div>
                <div className="bg-[#f2f5ee] px-3 py-2 sm:px-4 sm:py-3">
                  <p className="text-[10px] font-bold text-[#7b8a67]">{t("upcoming")}</p>
                  <p className="mt-1 text-xl font-black sm:text-2xl">{upcomingBookingsCount}</p>
                </div>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-between gap-3 border-b border-[#c9d2c3] pb-3 sm:mt-6">
              <h3 className="text-sm font-black uppercase tracking-wide sm:text-lg">
                {months[scheduleMonthDate.getMonth()]} {scheduleMonthDate.getFullYear()}
              </h3>
              <div className="flex shrink-0 gap-3 text-[10px] font-bold uppercase tracking-[0.14em] text-[#7b8a67] sm:tracking-[0.18em]">
                <button type="button" onClick={() => handleScheduleMonthChange("prev")}>
                  {t("previous")}
                </button>
                <button type="button" onClick={() => handleScheduleMonthChange("next")}>
                  {t("next")}
                </button>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-7 text-center text-[8px] font-bold uppercase tracking-normal text-[#7b8a67]/70 sm:mt-4 sm:text-[9px] sm:tracking-wider">
              {weekdays.map((day) => (
                <div key={day}>{day}</div>
              ))}
            </div>

            <div className="mt-2 grid grid-cols-7 gap-px border border-[#dfe6d8] bg-[#dfe6d8] sm:mt-3">
              {scheduleCalendarDays.map((date, index) => {
                if (!date) {
                  return (
                    <div
                      key={`schedule-empty-${index}`}
                      className="min-h-14 bg-white sm:min-h-20"
                    />
                  );
                }

                const dateStr = formatDateString(date);
                const dayBookings = bookingsByDate[dateStr] || [];
                const bookedMinutes = dayBookings.reduce(
                  (sum, booking) =>
                    sum + (timeToMinutes(booking.end_time) - timeToMinutes(booking.start_time)),
                  0
                );
                const bookedPercent = Math.min((bookedMinutes / totalBusinessMinutes) * 100, 100);
                const isSelected = selectedScheduleDateStr === dateStr;
                const isToday = dateStr === todayStr;
                const isFull = bookedMinutes >= totalBusinessMinutes;
                const combined = !overviewSpecialistId;
                const working = combined && !combinedNotice
                  ? specialists.filter(({ id }) =>
                      specialistWorksOnDate(id, date, workingDaysBySpecialist, timeOffBySpecialist, dateStr)
                    ).length
                  : null;
                const label = combined
                  ? combinedNotice || (working === 0 ? t("noOneIsWorking") : t("workingCount", { working: working ?? 0, total: specialists.length }))
                  : unavailableLabel(overviewSpecialistId, date, dateStr);
                const unavailable = combined ? working === 0 : !!label && !scheduleNotice;
                const notice = combined ? combinedNotice : scheduleNotice;

                return (
                  <button
                    key={dateStr}
                    type="button"
                    onClick={() => setSelectedScheduleDateStr(dateStr)}
                    title={label || undefined}
                    aria-label={label ? t("daySummary", { date: displayDate(dateStr, t), label, duration: formatDuration(bookedMinutes) }) : undefined}
                    className={`min-w-0 min-h-14 p-1.5 text-left transition-colors sm:min-h-20 sm:p-2 ${
                      isSelected ? "ring-2 ring-inset ring-[#151716]" : ""
                    } ${unavailable ? "bg-red-50 text-red-900 hover:bg-red-100" : notice ? "bg-gray-100 text-gray-600" : "bg-white hover:bg-[#f2f5ee]"}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className={`text-xs font-black sm:text-sm ${isToday && !unavailable && !notice ? "text-[#7b8a67]" : ""}`}>
                        {date.getDate()}
                      </span>
                      {bookedMinutes > 0 && (
                        <span
                          className={`h-2 w-2 rounded-full sm:h-2.5 sm:w-2.5 ${
                            isFull ? "bg-red-500" : "bg-amber-500"
                          }`}
                        />
                      )}
                    </div>
                    {label && (
                      <p className={`mt-1 text-[10px] font-bold sm:mt-3 ${combined ? "wrap-anywhere" : "truncate"}`}>
                        {label}
                      </p>
                    )}
                    {(combined || !label) && (
                      <p className={`mt-1 hidden text-[10px] font-bold sm:block ${combined ? "" : "sm:mt-3"} ${unavailable ? "" : "text-[#586256]"}`}>
                        {formatDuration(bookedMinutes)} {t("booked")}
                      </p>
                    )}
                    <div className="mt-2 h-1 bg-[#dfe7d8] sm:h-1.5">
                      <div
                        className={`h-full ${isFull ? "bg-red-500" : "bg-[#7b8a67]"}`}
                        style={{ width: `${bookedPercent}%` }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          <div className="grid gap-4 xl:grid-cols-2">
            <section className="border border-[#dfe6d8] bg-white p-5">
              <div className="mb-4 flex items-center justify-between border-b border-[#dfe6d8] pb-3">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-[#7b8a67]">
                    {t("selectedDate")}
                  </p>
                  <h3 className="mt-1 text-xl font-black">{displayDate(selectedScheduleDateStr, t)}</h3>
                </div>
                <p className="text-sm font-bold text-[#586256]">
                  {selectedDayBookings.length} {t("active")}
                  {selectedDayOverdueBookings.length
                    ? t("overdueCount", { count: selectedDayOverdueBookings.length })
                    : ""}
                </p>
              </div>

              <div className="space-y-2">
                {selectedDayBookings.length === 0 ? (
                  <p className="border border-[#d9ead0] bg-[#f2f8ed] p-3 text-sm font-semibold text-green-800">
                    {t("noBookingsOnThisDate")}
                  </p>
                ) : (
                  selectedDayBookings.map((booking) => {
                    const linkedServices = bookingServicesByBookingId[booking.id] || [];
                    const fallbackService = services.find(
                      (service) => service.id === booking.service_id
                    );
                    const bookingServices = linkedServices.length
                      ? linkedServices
                      : fallbackService
                        ? [fallbackService]
                        : [];
                    const isOverdue = isBookingOverdue(
                      booking,
                      todayStr,
                      currentMinutes
                    );
                    const isCurrent = isBookingCurrent(
                      booking,
                      todayStr,
                      currentMinutes
                    );

                    return (
                      <div
                        key={booking.id}
                        className={`border p-3 ${
                          isCurrent
                            ? "border-green-200 bg-green-50"
                            : isOverdue
                            ? "border-red-200 bg-red-50"
                            : "border-[#c9d2c3] bg-[#f7f8f5]"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex flex-col gap-1 text-xs font-semibold text-[#586256]">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-black text-[#151716]">
                                {booking.start_time.substring(0, 5)} -{" "}
                                {booking.end_time.substring(0, 5)}
                              </span>
                              {isOverdue ? (
                                <span className="bg-red-600 px-2 py-0.5 text-[9px] font-black uppercase tracking-[0.14em] text-white">
                                  {t("overdue")}
                                </span>
                              ) : null}
                              {isCurrent ? (
                                <span className="bg-green-700 px-2 py-0.5 text-[9px] font-black uppercase tracking-[0.14em] text-white">
                                  {t("inProgress")}
                                </span>
                              ) : null}
                            </div>
                            <span>{booking.client_name}</span>
                            <span>{booking.client_phone}</span>
                            <span>
                              {specialists.find(
                                (specialist) => specialist.id === booking.specialist_id
                              )?.name || t("noSpecialist")}
                            </span>
                            <span>{sourceName(booking.booking_source)}</span>
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {bookingServices.length ? (
                                bookingServices.map((service) => (
                                  <span
                                    key={`${booking.id}-${service.id}`}
                                    className="border border-[#c9d2c3] bg-white px-2 py-1 text-[10px] font-black text-[#151716]"
                                  >
                                    {service.title} · {formatDuration(service.duration_minutes)}
                                  </span>
                                ))
                              ) : (
                                <span className="border border-[#c9d2c3] bg-white px-2 py-1 text-[10px] font-black text-[#586256]">
                                  {t("noServiceSelected")}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="relative shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                setOpenBookingMenuId((current) =>
                                  current === booking.id ? null : booking.id
                                )
                              }
                              className="grid h-9 w-9 place-items-center text-2xl font-black leading-none text-[#586256] transition-colors hover:text-[#151716]"
                              aria-label={t("bookingActions")}
                              aria-expanded={openBookingMenuId === booking.id}
                            >
                              ⋮
                            </button>

                            {openBookingMenuId === booking.id ? (
                              <div className="absolute right-0 top-10 z-20 w-36 bg-white p-1 shadow-[0_14px_35px_rgba(21,23,22,0.14)]">
                                <button
                                  type="button"
                                  onClick={() => startEdit(booking)}
                                  className="block w-full px-3 py-2 text-left text-[10px] font-bold uppercase tracking-[0.14em] text-[#151716] transition-colors hover:bg-[#f2f5ee]"
                                >
                                  {t("editLabel")}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleComplete(booking.id)}
                                  className="block w-full px-3 py-2 text-left text-[10px] font-bold uppercase tracking-[0.14em] text-green-800 transition-colors hover:bg-[#f2f8ed]"
                                >
                                  {t("complete")}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDelete(booking.id)}
                                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-[10px] font-bold uppercase tracking-[0.14em] text-red-600 transition-colors hover:bg-red-50"
                                >
                                  <TrashIcon />
                                  {t("delete")}
                                </button>
                              </div>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </section>

            <section className="border border-[#dfe6d8] bg-white p-5">
              <div className="mb-4 border-b border-[#dfe6d8] pb-3">
                <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-[#7b8a67]">
                  {t("availableTimesLabel")}
                </p>
                <h3 className="mt-1 text-xl font-black">
                  {!overviewSpecialistId
                    ? t("chooseASpecialist")
                    : !selectedScheduleSpecialistAvailable
                    ? scheduleLabel
                    : selectedDayWorkdayIsOver
                    ? t("workingHoursHaveEnded")
                    : selectedService
                    ? t("availableCount", { count: selectedDayFreeSlots.length, duration: formatDuration(selectedDuration) })
                    : t("chooseAService")}
                </h3>
                {!overviewSpecialistId ? (
                  <p className="mt-2 text-xs font-bold leading-5 text-[#586256]">
                    {t("overviewSpecialistHint")}
                  </p>
                ) : null}
                {selectedServices.length ? (
                  <p className="mt-2 text-xs font-bold leading-5 text-[#586256]">
                    {selectedServices.map((service) => service.title).join(", ")}
                  </p>
                ) : null}
              </div>

              <div className="grid grid-cols-2 gap-2">
                {!overviewSpecialistId ? (
                  <p className="text-sm font-semibold text-[#586256]">
                    {t("specialistSlotsHint")}
                  </p>
                ) : !selectedService ? (
                  <p className="text-sm font-semibold text-[#586256]">
                    {t("serviceSlotsHint")}
                  </p>
                ) : !selectedScheduleSpecialistAvailable ? (
                  <p className="text-sm font-semibold text-[#586256]">
                    {scheduleLabel}
                  </p>
                ) : selectedDayWorkdayIsOver ? (
                  <p className="text-sm font-semibold text-[#586256]">
                    {t("workingHoursHaveEndedLabel")}
                  </p>
                ) : selectedDayFreeSlots.length === 0 ? (
                  <div className="space-y-2 sm:col-span-2">
                    <p className="text-sm font-semibold text-[#586256]">
                      {t("servicesTooLong")}
                    </p>
                    {selectedDayFreeGaps.length ? (
                      <div className="grid grid-cols-2 gap-2">
                        {selectedDayFreeGaps.map((gap) => (
                          <div
                            key={`${gap.start}-${gap.end}`}
                            className="border border-[#d9ead0] bg-[#f2f8ed] px-3 py-3 text-left text-xs font-black text-green-800"
                          >
                            <p>{gap.start} - {gap.end}</p>
                            <p className="mt-1 text-[10px] font-bold text-green-800/70">
                              {t("tooShort", { duration: formatDuration(selectedDuration) })}
                            </p>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-sm font-semibold text-[#586256]">
                        {t("thisDayIsFullyBooked")}
                      </p>
                    )}
                  </div>
                ) : (
                  selectedDayFreeSlots.map((slot) => (
                    <button
                      key={`${slot.start}-${slot.end}`}
                      type="button"
                      onClick={() => {
                        setSelectedSpecialistId(overviewSpecialistId);
                        setSelectedDateStr(selectedScheduleDateStr);
                        setSelectedSlot(slot);
                        setFormMonthDate(new Date(selectedScheduleDateStr));
                      }}
                      className="border border-[#d9ead0] bg-[#f2f8ed] px-3 py-3 text-left text-xs font-black text-green-800 transition-colors hover:border-green-700"
                    >
                      {slot.start} - {slot.end}
                    </button>
                  ))
                )}
              </div>
            </section>
          </div>
        </div>
          </div>
        </div>
      </div>
      </div>
    </main>
  );
}
