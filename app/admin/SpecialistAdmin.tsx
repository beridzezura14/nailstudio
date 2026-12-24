"use client";

import { translated, displayDate } from "@/lib/locale";
import { useTranslations, useLocale } from "next-intl";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { showToast } from "@/lib/toast";
import {
  TimeOffBySpecialist,
  WorkingDaysBySpecialist,
  specialistIsTimeOffOnDate,
  specialistWorksOnDate,
} from "@/lib/availability";

const studioDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tbilisi" });

function validDate(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

interface Service {
  id: string;
  title: string;
}

export interface AdminSpecialist {
  id: string;
  name: string;
  name_en: string | null;
  active: boolean;
  sort_order: number | null;
}

const emptyForm = {
  name: "",
  name_en: "",
  active: true,
  sort_order: "1",
  serviceIds: [] as string[],
  workingDays: [1, 2, 3, 4, 5, 6] as number[],
};

function formatDateString(date: Date) {
  const offset = date.getTimezoneOffset();
  const adjustedDate = new Date(date.getTime() - offset * 60 * 1000);
  return adjustedDate.toISOString().split("T")[0];
}

export function useSpecialistDraft() {
  const [timeOffForm, setTimeOffForm] = useState({
    start_date: "",
    end_date: "",
    reason: "",
  });
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  return { form, setForm, timeOffForm, setTimeOffForm, editingId, setEditingId, loading, setLoading };
}

export function SpecialistAdmin({
  draft, specialists, services, serviceIdsBySpecialistId, workingDaysBySpecialist,
  timeOffBySpecialist, loadError,
}: {
  draft: ReturnType<typeof useSpecialistDraft>;
  specialists: AdminSpecialist[];
  services: Service[];
  serviceIdsBySpecialistId: Record<string, string[]>;
  workingDaysBySpecialist: WorkingDaysBySpecialist;
  timeOffBySpecialist: TimeOffBySpecialist;
  loadError: string;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const weekdayOptions = [
    { value: 1, label: t("mon") },
    { value: 2, label: t("tue") },
    { value: 3, label: t("wed") },
    { value: 4, label: t("thu") },
    { value: 5, label: t("fri") },
    { value: 6, label: t("sat") },
    { value: 0, label: t("sun") },
  ];

  const { form, setForm, timeOffForm, setTimeOffForm, editingId, setEditingId, loading, setLoading } = draft;
  const today = studioDate.format(new Date());
  const earliestEnd = timeOffForm.start_date > today ? timeOffForm.start_date : today;

  const resetForm = () => {
    setEditingId(null);
    setForm(emptyForm);
    setTimeOffForm({ start_date: "", end_date: "", reason: "" });
  };

  const startEdit = (specialist: AdminSpecialist) => {
    setEditingId(specialist.id);
    setForm({
      name: specialist.name,
      name_en: specialist.name_en ?? "",
      active: specialist.active,
      sort_order: String(specialist.sort_order ?? specialists.length + 1),
      serviceIds: serviceIdsBySpecialistId[specialist.id] || [],
      workingDays: workingDaysBySpecialist[specialist.id] || [0, 1, 2, 3, 4, 5, 6],
    });
  };

  const toggleService = (id: string) => {
    setForm((current) => ({
      ...current,
      serviceIds: current.serviceIds.includes(id)
        ? current.serviceIds.filter((item) => item !== id)
        : [...current.serviceIds, id],
    }));
  };

  const toggleWorkingDay = (weekday: number) => {
    setForm((current) => {
      const exists = current.workingDays.includes(weekday);

      return {
        ...current,
        workingDays: exists
          ? current.workingDays.filter((day) => day !== weekday)
          : [...current.workingDays, weekday].sort((first, second) => first - second),
      };
    });
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!form.name.trim()) return;

    setLoading(true);
    const specialistId = editingId || crypto.randomUUID();
    const { error } = await supabase.from("specialists").upsert(
      {
        id: specialistId,
        name: form.name.trim(),
        name_en: form.name_en.trim() || null,
        active: form.active,
        sort_order: Number(form.sort_order),
      },
      { onConflict: "id" }
    );

    if (error) {
      setLoading(false);
      showToast(t("requestFailed"), "error");
      return;
    }

    const { error: deleteLinksError } = await supabase
      .from("specialist_services")
      .delete()
      .eq("specialist_id", specialistId);

    if (deleteLinksError) {
      setLoading(false);
      showToast(t("requestFailed"), "error");
      return;
    }

    if (form.serviceIds.length) {
      const { error: insertLinksError } = await supabase
        .from("specialist_services")
        .insert(
          form.serviceIds.map((serviceId) => ({
            specialist_id: specialistId,
            service_id: serviceId,
          }))
        );

      if (insertLinksError) {
        setLoading(false);
        showToast(t("requestFailed"), "error");
        return;
      }
    }

    const { error: deleteWorkingDaysError } = await supabase
      .from("specialist_working_days")
      .delete()
      .eq("specialist_id", specialistId);

    if (deleteWorkingDaysError) {
      setLoading(false);
      showToast(t("requestFailed"), "error");
      return;
    }

    if (form.workingDays.length) {
      const { error: insertWorkingDaysError } = await supabase
        .from("specialist_working_days")
        .insert(
          form.workingDays.map((weekday) => ({
            specialist_id: specialistId,
            weekday,
          }))
        );

      if (insertWorkingDaysError) {
        setLoading(false);
        showToast(t("requestFailed"), "error");
        return;
      }
    }

    setLoading(false);
    showToast(editingId ? t("specialistUpdated") : t("specialistAdded"), "success");
    resetForm();
  };

  const toggleActive = async (specialist: AdminSpecialist) => {
    const { error } = await supabase
      .from("specialists")
      .update({ active: !specialist.active })
      .eq("id", specialist.id);

    if (error) {
      showToast(t("requestFailed"), "error");
      return;
    }

    showToast(
      specialist.active ? t("specialistHidden") : t("specialistIsNowVisible"),
      "success"
    );
  };

  const deleteSpecialist = async (specialist: AdminSpecialist) => {
    if (!confirm(t("deleteSpecialist", { name: translated(locale, specialist.name, specialist.name_en) }))) return;

    const { error } = await supabase
      .from("specialists")
      .delete()
      .eq("id", specialist.id);

    if (error) {
      showToast(t("requestFailed"), "error");
      return;
    }

    if (editingId === specialist.id) resetForm();
    showToast(t("specialistDeleted"), "success");
  };

  const addTimeOff = async () => {
    if (!editingId) return;
    const { start_date, end_date } = timeOffForm;
    if (!validDate(start_date) || !validDate(end_date)) {
      showToast(t("enterValidStartAndEndDates"), "error");
      return;
    }
    const currentDate = studioDate.format(new Date());
    if (start_date < currentDate || end_date < currentDate) {
      showToast(t("pastDateError"), "error");
      return;
    }

    if (end_date < start_date) {
      showToast(t("timeOffOrderError"), "error");
      return;
    }

    const { error } = await supabase.from("specialist_time_off").insert({
      specialist_id: editingId,
      start_date: timeOffForm.start_date,
      end_date: timeOffForm.end_date,
      reason: timeOffForm.reason.trim() || null,
    });

    if (error) {
      showToast(t("requestFailed"), "error");
      return;
    }

    setTimeOffForm({ start_date: "", end_date: "", reason: "" });
    showToast(t("timeOffAdded"), "success");
  };

  const deleteTimeOff = async (id?: string) => {
    if (!id) return;

    const { error } = await supabase.from("specialist_time_off").delete().eq("id", id);

    if (error) {
      showToast(t("requestFailed"), "error");
      return;
    }

    showToast(t("timeOffRemoved"), "success");
  };

  return (
    <section className="border border-[#c9d2c3] bg-white p-4 shadow-[0_15px_40px_rgba(21,23,22,0.02)] sm:p-6">
      <div className="mb-6 flex flex-col gap-3 border-b border-[#c9d2c3] pb-5 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="mb-1 text-[10px] font-bold uppercase tracking-[0.3em] text-[#7b8a67]">
            {t("specialists")}
          </p>
          <h2 className="text-2xl font-black tracking-normal">
            {t("manageSpecialists")}
          </h2>
        </div>
        <p className="text-xs font-bold text-[#586256]">
          {t("specialistsInTotal", { count: specialists.length })}
        </p>
      </div>

      {loadError ? (
        <div className="mb-6 border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold leading-6 text-red-700">
          {loadError}
          <br />
          {t("run")} <span className="font-black">supabase/add_specialists.sql</span>{" "}
          {t("inTheSupabaseSqlEditor")}
        </div>
      ) : null}

      <div className="grid gap-6 2xl:grid-cols-[420px_1fr] 2xl:gap-8">
        <form onSubmit={handleSubmit} className="catalog-form min-w-0 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-1">
            <fieldset>
              <legend><span>KA</span> <b lang="ka">ქართული</b></legend>
              <label className="block min-w-0">
                <span className="mb-1 block text-xs font-semibold text-[#475243]">
                  {t("name")}
                </span>
                <input
                  type="text"
                  required
                  lang="ka"
                  value={form.name}
                  onChange={(event) => setForm({ ...form, name: event.target.value })}
                  placeholder={t("nino")}
                  className="text-sm"
                />
              </label>
            </fieldset>
            <fieldset>
              <legend><span>EN</span> <b lang="en">English</b></legend>
              <label className="block min-w-0">
                <span className="mb-1 block text-xs font-semibold text-[#475243]">
                  {t("name")}
                </span>
                <input
                  type="text"
                  lang="en"
                  value={form.name_en}
                  onChange={(event) => setForm({ ...form, name_en: event.target.value })}
                  className="text-sm"
                />
              </label>
            </fieldset>
          </div>

          <fieldset>
            <legend>{t("sharedSettings")}</legend>
            <div className="grid grid-cols-[5rem_1fr] items-end gap-3">
              <label className="block min-w-0">
                <span className="mb-1 block text-xs font-semibold text-[#475243]">
                  {t("order")}
                </span>
                <input
                  type="number"
                  min="1"
                  required
                  value={form.sort_order}
                  onChange={(event) =>
                    setForm({ ...form, sort_order: event.target.value })
                  }
                  className="text-sm"
                />
              </label>
              <label className="flex min-h-10 items-center gap-2 text-sm font-semibold text-[#475243]">
                <input
                  type="checkbox"
                  checked={form.active}
                  onChange={(event) => setForm({ ...form, active: event.target.checked })}
                  className="h-4 w-4 accent-[#151716]"
                />
                {t("activeSpecialist")}
              </label>
            </div>
            <div>
              <p className="mb-2 text-xs font-semibold text-[#475243]">
                {t("services")}
              </p>
              <div className="grid max-h-56 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
                {services.map((service) => {
                  const isSelected = form.serviceIds.includes(service.id);

                  return (
                    <button
                      key={service.id}
                      type="button"
                      onClick={() => toggleService(service.id)}
                      className={`border px-3 py-2 text-left text-xs font-black transition-colors ${
                        isSelected
                          ? "border-[#151716] bg-[#151716] text-white"
                          : "border-[#dfe6d8] text-[#151716] hover:border-[#151716]"
                      }`}
                    >
                      {service.title}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <p className="mb-2 text-xs font-semibold text-[#475243]">
                {t("workingDays")}
              </p>
              <div className="grid grid-cols-4 gap-2 sm:grid-cols-7">
                {weekdayOptions.map((day) => {
                  const isSelected = form.workingDays.includes(day.value);

                  return (
                    <button
                      key={day.value}
                      type="button"
                      onClick={() => toggleWorkingDay(day.value)}
                      className={`border px-2 py-2 text-[10px] font-black uppercase transition-colors ${
                        isSelected
                          ? "border-[#151716] bg-[#151716] text-white"
                          : "border-[#dfe6d8] text-[#586256] hover:border-[#151716]"
                      }`}
                    >
                      {day.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {editingId ? (
              <div className="border border-[#dfe6d8] bg-[#f7f8f5] p-3">
                <p className="mb-3 text-xs font-semibold text-[#475243]">
                  {t("timeOff")}
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block min-w-0">
                    <span className="mb-1 block text-xs font-semibold text-[#475243]">
                      {t("start")}
                    </span>
                    <input
                      type="date"
                      min={today}
                      value={timeOffForm.start_date}
                      onChange={(event) =>
                        setTimeOffForm((current) => ({
                          ...current,
                          start_date: event.target.value,
                        }))
                      }
                      className="text-sm"
                    />
                  </label>

                  <label className="block min-w-0">
                    <span className="mb-1 block text-xs font-semibold text-[#475243]">
                      {t("end")}
                    </span>
                    <input
                      type="date"
                      min={earliestEnd}
                      value={timeOffForm.end_date}
                      onChange={(event) =>
                        setTimeOffForm((current) => ({
                          ...current,
                          end_date: event.target.value,
                        }))
                      }
                      className="text-sm"
                    />
                  </label>
                </div>

                <input
                  type="text"
                  value={timeOffForm.reason}
                  onChange={(event) =>
                    setTimeOffForm((current) => ({
                      ...current,
                      reason: event.target.value,
                    }))
                  }
                  placeholder={t("reasonEGPersonalLeave")}
                  aria-label={t("reasonEGPersonalLeave")}
                  className="mt-3 text-sm"
                />

                <button
                  type="button"
                  onClick={addTimeOff}
                  className="mt-3 border border-[#151716] px-4 py-2.5 text-[10px] font-black uppercase tracking-[0.16em] text-[#151716] hover:bg-[#151716] hover:text-white"
                >
                  {t("add")}
                </button>

                <div className="mt-3 space-y-2">
                  {(timeOffBySpecialist[editingId] || []).map((period) => (
                    <div
                      key={period.id}
                      className="flex items-center justify-between gap-3 border border-[#dfe6d8] bg-white px-3 py-2 text-xs font-bold text-[#586256]"
                    >
                      <span>
                        {displayDate(period.start_date, t)} - {displayDate(period.end_date, t)}
                        {period.reason ? ` · ${period.reason}` : ""}
                      </span>
                      <button
                        type="button"
                        onClick={() => deleteTimeOff(period.id)}
                        className="text-[10px] font-black uppercase text-red-600"
                      >
                        {t("delete")}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </fieldset>

          <div className="flex gap-2">
            <button
              type="submit"
              disabled={loading}
              className="bg-[#151716] px-5 py-3 text-[10px] font-bold uppercase tracking-[0.25em] text-white transition-colors hover:bg-[#2f3430] disabled:bg-[#c9d2c3]"
            >
              {loading ? t("saving") : editingId ? t("update") : t("add")}
            </button>
            {editingId ? (
              <button
                type="button"
                onClick={resetForm}
                className="border border-[#c9d2c3] px-5 py-3 text-[10px] font-bold uppercase tracking-[0.25em] text-[#151716]"
              >
                {t("cancel")}
              </button>
            ) : null}
          </div>
        </form>

        <div className="space-y-2">
          {specialists.map((specialist) => {
            const specialistServiceIds = serviceIdsBySpecialistId[specialist.id] || [];
            const specialistServices = services.filter((service) =>
              specialistServiceIds.includes(service.id)
            );
            const todayStr = formatDateString(new Date());
            const specialistTimeOff = timeOffBySpecialist[specialist.id] || [];
            const activeTimeOff = specialistTimeOff.find(
              (period) => period.start_date <= todayStr && period.end_date >= todayStr
            );
            const upcomingTimeOff = specialistTimeOff.find(
              (period) => period.end_date >= todayStr
            );
            const activeReason = activeTimeOff?.reason?.trim() || t("away");
            const upcomingReason = upcomingTimeOff?.reason?.trim() || t("away");
            const isOnVacation = specialistIsTimeOffOnDate(
              specialist.id,
              timeOffBySpecialist,
              todayStr
            );
            const worksToday = specialistWorksOnDate(
              specialist.id,
              new Date(),
              workingDaysBySpecialist,
              timeOffBySpecialist,
              todayStr
            );
            const workingDayLabels = (workingDaysBySpecialist[specialist.id] || [])
              .map(
                (weekday) =>
                  weekdayOptions.find((option) => option.value === weekday)?.label
              )
              .filter(Boolean);

            return (
              <div
                key={specialist.id}
                className={`grid gap-4 border p-4 md:grid-cols-[56px_1fr_auto] md:items-center ${
                  isOnVacation || !worksToday
                    ? "border-[#dfe6d8] bg-[#f2f5ee]"
                    : specialist.active
                    ? "border-[#dfe6d8]"
                    : "border-[#dfe6d8] bg-[#f2f5ee] opacity-70"
                }`}
              >
                <p className="text-xl font-black text-[#7b8a67]">
                  {specialist.sort_order ?? "-"}
                </p>

                <div>
                  <h3 className="text-base font-black text-[#151716]">
                    {translated(locale, specialist.name, specialist.name_en)}
                  </h3>
                  {isOnVacation ? (
                    <p className="mt-2 inline-block bg-[#151716] px-2 py-1 text-[9px] font-black uppercase tracking-[0.16em] text-white">
                      {activeReason}
                    </p>
                  ) : null}
                  {!activeTimeOff && upcomingTimeOff ? (
                    <p className="mt-2 inline-block bg-[#dfe8d5] px-2 py-1 text-[9px] font-black uppercase tracking-[0.16em] text-[#151716]">
                      {upcomingReason}: {displayDate(upcomingTimeOff.start_date, t)} - {displayDate(upcomingTimeOff.end_date, t)}
                    </p>
                  ) : null}
                  {!isOnVacation && !worksToday ? (
                    <p className="mt-2 inline-block border border-[#c9d2c3] bg-white px-2 py-1 text-[9px] font-black uppercase tracking-[0.16em] text-[#586256]">
                      {t("offToday")}
                    </p>
                  ) : null}
                  <p className="mt-2 text-sm leading-6 text-[#586256]">
                    {specialistServices.length
                      ? specialistServices.map((service) => service.title).join(", ")
                      : t("noServicesSelected")}
                  </p>
                  <p className="mt-1 text-xs font-bold text-[#7b8a67]">
                    {workingDayLabels.length
                      ? t("workingDaysList", { days: workingDayLabels.join(", ") })
                      : t("noWorkingDaysSelected")}
                  </p>
                </div>

                <div className="flex flex-wrap gap-2 md:justify-end">
                  <button
                    type="button"
                    onClick={() => startEdit(specialist)}
                    className="border border-[#c9d2c3] px-3 py-2 text-[10px] font-bold text-[#151716] hover:bg-[#f2f5ee]"
                  >
                    {t("editLabel")}
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleActive(specialist)}
                    className="border border-[#c9d2c3] px-3 py-2 text-[10px] font-bold text-[#586256] hover:bg-[#f2f5ee]"
                  >
                    {specialist.active ? t("hide") : t("show")}
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteSpecialist(specialist)}
                    className="border border-transparent px-3 py-2 text-[10px] font-bold text-red-600 hover:border-red-200 hover:bg-red-50"
                  >
                    {t("delete")}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
