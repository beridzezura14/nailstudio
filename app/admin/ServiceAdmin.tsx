"use client";

import { translated } from "@/lib/locale";
import { useTranslations, useLocale } from "next-intl";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { showToast } from "@/lib/toast";

export interface AdminService {
  id: string;
  title: string;
  title_en: string | null;
  description: string;
  description_en: string | null;
  price: number;
  duration_minutes: number;
  active: boolean;
  sort_order: number | null;
}

const emptyForm = {
  id: "",
  title: "",
  title_en: "",
  description: "",
  description_en: "",
  price: "0",
  duration_minutes: "30",
  active: true,
  sort_order: "1",
};

export function useServiceDraft() {
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  return { form, setForm, editingId, setEditingId, loading, setLoading };
}

export function ServiceAdmin({ services, draft, loadError }: {
  services: AdminService[];
  draft: ReturnType<typeof useServiceDraft>;
  loadError: string;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const { form, setForm, editingId, setEditingId, loading, setLoading } = draft;

  const resetForm = () => {
    setEditingId(null);
    setForm(emptyForm);
  };

  const startEdit = (service: AdminService) => {
    setEditingId(service.id);
    setForm({
      id: service.id,
      title: service.title,
      title_en: service.title_en ?? "",
      description: service.description ?? "",
      description_en: service.description_en ?? "",
      price: String(service.price),
      duration_minutes: String(service.duration_minutes),
      active: service.active,
      sort_order: String(service.sort_order ?? services.length + 1),
    });
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!form.title.trim()) return;

    setLoading(true);

    const payload = {
      id: editingId || crypto.randomUUID(),
      title: form.title.trim(),
      title_en: form.title_en.trim() || null,
      description: form.description.trim(),
      description_en: form.description_en.trim() || null,
      price: Number(form.price),
      duration_minutes: Number(form.duration_minutes),
      active: form.active,
      sort_order: Number(form.sort_order),
    };

    const { error } = await supabase.from("services").upsert(payload, {
      onConflict: "id",
    });

    setLoading(false);

    if (error) {
      showToast(t("requestFailed"), "error");
      return;
    }

    showToast(editingId ? t("serviceUpdated") : t("serviceAdded"), "success");
    resetForm();
  };

  const toggleActive = async (service: AdminService) => {
    const { error } = await supabase
      .from("services")
      .update({ active: !service.active })
      .eq("id", service.id);

    if (error) {
      showToast(t("requestFailed"), "error");
      return;
    }

    showToast(service.active ? t("serviceHidden") : t("serviceIsNowVisible"), "success");
  };

  const deleteService = async (service: AdminService) => {
    if (!confirm(t("deleteService", { title: translated(locale, service.title, service.title_en) }))) return;

    const { error } = await supabase.from("services").delete().eq("id", service.id);

    if (error) {
      showToast(t("requestFailed"), "error");
      return;
    }

    if (editingId === service.id) resetForm();
    showToast(t("serviceDeleted"), "success");
  };

  return (
    <section className="mb-8 border border-[#c9d2c3] bg-white p-4 shadow-[0_15px_40px_rgba(21,23,22,0.02)] sm:p-6">
      <div className="mb-6 flex flex-col gap-3 border-b border-[#c9d2c3] pb-5 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="mb-1 text-[10px] font-bold uppercase tracking-[0.3em] text-[#7b8a67]">
            {t("services")}
          </p>
          <h2 className="text-2xl font-black tracking-normal">{t("manageServices")}</h2>
        </div>
        <p className="text-xs font-bold text-[#586256]">
          {t("servicesInTotal", { count: services.length })}
        </p>
      </div>

      {loadError && (
        <div className="mb-6 border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold leading-6 text-red-700">
          {loadError}
          <br />
          {t("run")} <span className="font-black">supabase/upsert_services.sql</span>{" "}
          {t("sqlRefreshHint")}
        </div>
      )}

      <div className="grid gap-6 2xl:grid-cols-[420px_1fr] 2xl:gap-8">
        <form onSubmit={handleSubmit} className="catalog-form min-w-0 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-1">
            <fieldset>
              <legend><span>KA</span> <b lang="ka">ქართული</b></legend>
              <label className="block min-w-0">
                <span className="mb-1 block text-xs font-semibold text-[#475243]">
                  {t("title")}
                </span>
                <input
                  type="text"
                  required
                  lang="ka"
                  value={form.title}
                  onChange={(event) => setForm({ ...form, title: event.target.value })}
                  placeholder={t("gelPolishShellac")}
                  className="text-sm"
                />
              </label>
              <label className="block min-w-0">
                <span className="mb-1 block text-xs font-semibold text-[#475243]">
                  {t("description")}
                </span>
                <textarea
                  rows={2}
                  lang="ka"
                  value={form.description}
                  onChange={(event) =>
                    setForm({ ...form, description: event.target.value })
                  }
                  placeholder={t("shortDescription")}
                  className="resize-y text-sm"
                />
              </label>
            </fieldset>
            <fieldset>
              <legend><span>EN</span> <b lang="en">English</b></legend>
              <label className="block min-w-0">
                <span className="mb-1 block text-xs font-semibold text-[#475243]">
                  {t("title")}
                </span>
                <input
                  type="text"
                  lang="en"
                  value={form.title_en}
                  onChange={(event) => setForm({ ...form, title_en: event.target.value })}
                  className="text-sm"
                />
              </label>
              <label className="block min-w-0">
                <span className="mb-1 block text-xs font-semibold text-[#475243]">
                  {t("description")}
                </span>
                <textarea
                  lang="en"
                  rows={2}
                  value={form.description_en}
                  onChange={(event) =>
                    setForm({ ...form, description_en: event.target.value })
                  }
                  className="resize-y text-sm"
                />
              </label>
            </fieldset>
          </div>

          <fieldset>
            <legend>{t("sharedSettings")}</legend>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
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
              <label className="block min-w-0">
                <span className="mb-1 block text-xs font-semibold text-[#475243]">
                  {t("price")}
                </span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  required
                  value={form.price}
                  onChange={(event) => setForm({ ...form, price: event.target.value })}
                  className="text-sm"
                />
              </label>
              <label className="block min-w-0">
                <span className="mb-1 block text-xs font-semibold text-[#475243]">
                  {t("duration")}
                </span>
                <input
                  type="number"
                  min="15"
                  step="15"
                  required
                  value={form.duration_minutes}
                  onChange={(event) =>
                    setForm({ ...form, duration_minutes: event.target.value })
                  }
                  className="text-sm"
                />
              </label>
            </div>
            <label className="flex min-h-10 items-center gap-2 text-sm font-semibold text-[#475243]">
              <input
                type="checkbox"
                checked={form.active}
                onChange={(event) => setForm({ ...form, active: event.target.checked })}
                className="h-4 w-4 accent-[#151716]"
              />
              {t("activeService")}
            </label>
          </fieldset>

          <div className="flex gap-2">
            <button
              type="submit"
              disabled={loading}
              className="bg-[#151716] px-5 py-3 text-[10px] font-bold uppercase tracking-[0.25em] text-white transition-colors hover:bg-[#2f3430] disabled:bg-[#c9d2c3]"
            >
              {loading ? t("saving") : editingId ? t("update") : t("add")}
            </button>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="border border-[#c9d2c3] px-5 py-3 text-[10px] font-bold uppercase tracking-[0.25em] text-[#151716]"
              >
                {t("cancel")}
              </button>
            )}
          </div>
        </form>

        <div className="space-y-2">
          {services.map((service) => (
            <div
              key={service.id}
              className={`grid gap-4 border p-4 md:grid-cols-[56px_1fr_auto] md:items-center ${
                service.active ? "border-[#dfe6d8]" : "border-[#dfe6d8] bg-[#f2f5ee] opacity-70"
              }`}
            >
              <p className="text-xl font-black text-[#7b8a67]">
                {service.sort_order ?? "-"}
              </p>

              <div>
                <div className="flex flex-wrap items-center gap-3">
                  <h3 className="text-base font-black text-[#151716]">
                    {translated(locale, service.title, service.title_en)}
                  </h3>
                  <span className="text-xs font-bold text-[#586256]">
                    {service.duration_minutes} {t("min")}
                  </span>
                  <span className="text-xs font-bold text-[#586256]">
                    ₾{service.price}
                  </span>
                </div>
                <p className="mt-2 text-sm leading-6 text-[#586256]">
                  {translated(locale, service.description ?? "", service.description_en)}
                </p>
              </div>

              <div className="flex flex-wrap gap-2 md:justify-end">
                <button
                  type="button"
                  onClick={() => startEdit(service)}
                  className="border border-[#c9d2c3] px-3 py-2 text-[10px] font-bold text-[#151716] hover:bg-[#f2f5ee]"
                >
                  {t("editLabel")}
                </button>
                <button
                  type="button"
                  onClick={() => toggleActive(service)}
                  className="border border-[#c9d2c3] px-3 py-2 text-[10px] font-bold text-[#586256] hover:bg-[#f2f5ee]"
                >
                  {service.active ? t("hide") : t("show")}
                </button>
                <button
                  type="button"
                  onClick={() => deleteService(service)}
                  className="border border-transparent px-3 py-2 text-[10px] font-bold text-red-600 hover:border-red-200 hover:bg-red-50"
                >
                  {t("delete")}
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
