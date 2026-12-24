"use client";

import StudioLogo from "@/app/components/StudioLogo";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Link, LanguageSwitcher } from "@/app/components/Language";
import { useRouter } from "next/navigation";
import { isCurrentAdmin } from "@/lib/admin-auth";
import { supabase } from "@/lib/supabase";
import { showToast } from "@/lib/toast";

export default function LoginForm() {
  const t = useTranslations();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data }) => {
      const session = data.session;

      if (session && await isCurrentAdmin()) {
        router.replace("/admin");
        return;
      }

      setChecking(false);
    });
  }, [router]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoading(true);

    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });

    if (error) {
      setLoading(false);
      showToast(t("loginFailed"), "error");
      return;
    }

    if (!(await isCurrentAdmin())) {
      await supabase.auth.signOut();
      setLoading(false);
      showToast(t("adminAccessDenied"), "error");
      return;
    }

    showToast(t("youAreSignedIn"), "success");
    router.replace("/admin");
  };

  if (checking) {
    return (
      <div className="grid min-h-screen place-items-center bg-[#f7f8f5] px-4 text-[#151716]">
        <p className="text-sm font-black">{t("checkingYourSession")}</p>
      </div>
    );
  }

  return (
    <main className="grid min-h-screen place-items-center bg-[#f7f8f5] px-4 py-10 text-[#151716]">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md border border-[#dfe6d8] bg-white p-5 shadow-[0_24px_70px_rgba(21,23,22,0.12)] sm:p-7"
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <StudioLogo />
          <LanguageSwitcher />
        </div>
        <div className="mb-7 border-b border-[#dfe6d8] pb-5">
          <p className="mb-2 text-[10px] font-black uppercase tracking-[0.32em] text-[#7b8a67]">
            {t("admin")}
          </p>
          <h1 className="text-2xl font-black uppercase tracking-normal">
            {t("signIn")}
          </h1>
        </div>

        <div className="space-y-5">
          <label className="block border-b border-[#c9d2c3] pb-2 focus-within:border-[#151716]">
            <span className="mb-1.5 block text-[9px] font-bold uppercase tracking-[0.3em] text-[#7b8a67]">
              {t("email")}
            </span>
            <input
              type="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="w-full bg-transparent text-sm font-bold tracking-wide outline-none"
              autoComplete="email"
            />
          </label>

          <label className="block border-b border-[#c9d2c3] pb-2 focus-within:border-[#151716]">
            <span className="mb-1.5 block text-[9px] font-bold uppercase tracking-[0.3em] text-[#7b8a67]">
              {t("password")}
            </span>
            <input
              type="password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="w-full bg-transparent text-sm font-bold tracking-wide outline-none"
              autoComplete="current-password"
            />
          </label>
        </div>

        <button
          type="submit"
          disabled={loading}
          className="mt-7 w-full bg-[#151716] py-3.5 text-[10px] font-black uppercase tracking-[0.24em] text-white transition-colors hover:bg-[#2f3430] disabled:cursor-not-allowed disabled:bg-neutral-200 disabled:text-neutral-400"
        >
          {loading ? t("signingIn") : t("signIn")}
        </button>

        <Link
          href="/"
          className="mt-5 block text-center text-[10px] font-black uppercase tracking-[0.2em] text-[#586256] hover:text-[#151716]"
        >
          {t("backToHome")}
        </Link>
      </form>
    </main>
  );
}
