"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { createPasswordVerifier, supabase } from "@/lib/supabase";
import { showToast } from "@/lib/toast";

const inputClass =
  "mt-1 w-full border border-[#c9d2c3] bg-white px-3 py-2 text-base font-normal focus:outline-[#586256]";

export function ChangePasswordDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations();
  const dialog = useRef<HTMLDialogElement>(null);
  const [visible, setVisible] = useState(false);
  const [loading, setLoading] = useState(false);
  const [needsCode, setNeedsCode] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const currentPassword = String(data.get("current") ?? "");
    const password = String(data.get("password") ?? "");
    const nonce = String(data.get("nonce") ?? "").trim();
    if (!currentPassword) return setMessage(t("enterYourCurrentPassword"));
    if (Array.from(password).length < 8) return setMessage(t("useAtLeast8Characters"));
    if (password !== data.get("confirm")) return setMessage(t("thePasswordsDoNotMatch"));
    if (needsCode && !nonce) return setMessage(t("enterTheVerificationCode"));

    setLoading(true);
    setMessage("");
    try {
      const { data: { user }, error: userError } = await supabase.auth.getUser();
      if (userError || !user?.email) return setMessage(t("pleaseSignInAgain"));

      const verifier = createPasswordVerifier();
      const check = await verifier.auth.signInWithPassword({
        email: user.email,
        password: currentPassword,
      });
      if (check.error) {
        return setMessage(check.error.code === "invalid_credentials"
          ? t("theCurrentPasswordIsIncorrect")
          : t("verifyPasswordFailed"));
      }
      const { error: signOutError } = await verifier.auth.signOut({ scope: "local" });
      if (signOutError || check.data.user.id !== user.id) {
        return setMessage(t("verifyPasswordSignIn"));
      }

      const { error } = await supabase.auth.updateUser({
        current_password: currentPassword,
        password,
        ...(needsCode ? { nonce } : {}),
      });
      if (!error) {
        form.reset();
        dialog.current?.close();
        showToast(t("passwordChangedSuccessfully"));
        return;
      }

      switch (error.code) {
        case "current_password_required":
        case "current_password_mismatch":
        case "invalid_credentials":
          setMessage(t("theCurrentPasswordIsIncorrect"));
          break;
        case "reauthentication_needed":
        case "reauth_nonce_missing": {
          const result = await supabase.auth.reauthenticate();
          if (result.error) {
            setMessage(t("verificationSendFailed"));
          } else {
            setVisible(false);
            setNeedsCode(true);
          }
          break;
        }
        case "reauthentication_not_valid":
        case "otp_expired":
          setMessage(t("theCodeIsInvalidOrExpired"));
          break;
        case "same_password":
          setMessage(t("passwordUnchanged"));
          break;
        case "weak_password":
          setMessage(t("chooseAStrongerPassword"));
          break;
        default:
          setMessage(error.status === 401 || error.status === 403 || error.code === "session_not_found"
            ? t("pleaseSignInAgain")
            : t("passwordChangeFailed"));
      }
    } catch {
      setMessage(t("checkConnection"));
    } finally {
      setLoading(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="password-title"
      onClose={onClose}
      onCancel={(event) => { if (loading) event.preventDefault(); }}
      className="m-auto w-[calc(100%-2rem)] max-w-sm border border-[#dfe6d8] bg-white p-5 text-[#151716] shadow-xl backdrop:bg-black/35"
    >
      <h2 id="password-title" className="text-lg font-black">{t("changePassword")}</h2>
      <p className="mt-1 text-xs text-[#586256]">{t("passwordLengthHint")}</p>
      <form onSubmit={submit} noValidate>
        <fieldset disabled={loading} className="mt-4 space-y-3 text-xs font-bold">
          {[
            ["current", t("currentPassword")],
            ["password", t("newPassword")],
            ["confirm", t("confirmNewPassword")],
          ].map(([name, label]) => (
            <label key={name} className="block">
              {label}
              <input
                name={name}
                type={visible ? "text" : "password"}
                autoComplete={name === "current" ? "current-password" : "new-password"}
                minLength={name === "current" ? undefined : 8}
                required
                className={inputClass}
              />
            </label>
          ))}
          <label className="flex items-center gap-2 text-[#586256]">
            <input type="checkbox" checked={visible} onChange={(event) => setVisible(event.target.checked)} />
            {t("showPasswords")}
          </label>
          {needsCode && (
            <label className="block" aria-live="polite">
              {t("enterTheVerificationCodeWeSent")}
              <input name="nonce" autoComplete="one-time-code" required className={inputClass} />
            </label>
          )}
          {message && <p role="alert" className="text-red-600">{message}</p>}
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={() => dialog.current?.close()} className="border border-[#dfe6d8] px-3 py-3 hover:bg-[#f2f5ee]">
              {t("cancel")}
            </button>
            <button type="submit" className="bg-[#151716] px-4 py-3 text-white hover:bg-[#586256] disabled:opacity-60">
              {loading ? t("working") : t("save")}
            </button>
          </div>
        </fieldset>
      </form>
    </dialog>
  );
}
