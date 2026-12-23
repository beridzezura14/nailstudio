import { useEffect, useRef, useState, type FormEvent } from "react";
import { createPasswordVerifier, supabase } from "@/lib/supabase";
import { showToast } from "@/lib/toast";

const inputClass =
  "mt-1 w-full border border-[#c9d2c3] bg-white px-3 py-2 text-base font-normal focus:outline-[#586256]";

export function ChangePasswordDialog({ onClose }: { onClose: () => void }) {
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
    if (!currentPassword) return setMessage("შეიყვანეთ მიმდინარე პაროლი.");
    if (Array.from(password).length < 8) return setMessage("პაროლი მინიმუმ 8 სიმბოლოს უნდა შეიცავდეს.");
    if (password !== data.get("confirm")) return setMessage("პაროლები არ ემთხვევა.");
    if (needsCode && !nonce) return setMessage("შეიყვანეთ დადასტურების კოდი.");

    setLoading(true);
    setMessage("");
    try {
      const { data: { user }, error: userError } = await supabase.auth.getUser();
      if (userError || !user?.email) return setMessage("გთხოვთ, ხელახლა შედით ანგარიშში.");

      const verifier = createPasswordVerifier();
      const check = await verifier.auth.signInWithPassword({
        email: user.email,
        password: currentPassword,
      });
      if (check.error) {
        return setMessage(check.error.code === "invalid_credentials"
          ? "მიმდინარე პაროლი არასწორია."
          : "პაროლის შემოწმება ვერ მოხერხდა. მოგვიანებით სცადეთ თავიდან.");
      }
      const { error: signOutError } = await verifier.auth.signOut({ scope: "local" });
      if (signOutError || check.data.user.id !== user.id) {
        return setMessage("პაროლის შემოწმება ვერ მოხერხდა. ხელახლა შედით ანგარიშში.");
      }

      const { error } = await supabase.auth.updateUser({
        current_password: currentPassword,
        password,
        ...(needsCode ? { nonce } : {}),
      });
      if (!error) {
        form.reset();
        dialog.current?.close();
        showToast("პაროლი წარმატებით შეიცვალა.");
        return;
      }

      switch (error.code) {
        case "current_password_required":
        case "current_password_mismatch":
        case "invalid_credentials":
          setMessage("მიმდინარე პაროლი არასწორია.");
          break;
        case "reauthentication_needed":
        case "reauth_nonce_missing": {
          const result = await supabase.auth.reauthenticate();
          if (result.error) {
            setMessage("კოდი ვერ გაიგზავნა. ხელახლა შედით ანგარიშში და სცადეთ თავიდან.");
          } else {
            setVisible(false);
            setNeedsCode(true);
          }
          break;
        }
        case "reauthentication_not_valid":
        case "otp_expired":
          setMessage("კოდი არასწორია ან ვადა გაუვიდა. სცადეთ თავიდან ან ხელახლა შედით ანგარიშში.");
          break;
        case "same_password":
          setMessage("ახალი პაროლი უნდა განსხვავდებოდეს მიმდინარე პაროლისგან.");
          break;
        case "weak_password":
          setMessage("პაროლი სუსტია. აირჩიეთ უფრო ძლიერი პაროლი.");
          break;
        default:
          setMessage(error.status === 401 || error.status === 403 || error.code === "session_not_found"
            ? "გთხოვთ, ხელახლა შედით ანგარიშში."
            : "პაროლი ვერ შეიცვალა. მოგვიანებით სცადეთ თავიდან.");
      }
    } catch {
      setMessage("შეამოწმეთ ინტერნეტთან კავშირი და სცადეთ თავიდან.");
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
      <h2 id="password-title" className="text-lg font-black">პაროლის შეცვლა</h2>
      <p className="mt-1 text-xs text-[#586256]">ახალი პაროლი უნდა შეიცავდეს მინიმუმ 8 სიმბოლოს.</p>
      <form onSubmit={submit} noValidate>
        <fieldset disabled={loading} className="mt-4 space-y-3 text-xs font-bold">
          {[
            ["current", "მიმდინარე პაროლი"],
            ["password", "ახალი პაროლი"],
            ["confirm", "გაიმეორეთ ახალი პაროლი"],
          ].map(([name, label]) => (
            <label key={label} className="block">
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
            პაროლების ჩვენება
          </label>
          {needsCode && (
            <label className="block" aria-live="polite">
              შეიყვანეთ გამოგზავნილი დადასტურების კოდი
              <input name="nonce" autoComplete="one-time-code" required className={inputClass} />
            </label>
          )}
          {message && <p role="alert" className="text-red-600">{message}</p>}
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={() => dialog.current?.close()} className="border border-[#dfe6d8] px-3 py-3 hover:bg-[#f2f5ee]">
              გაუქმება
            </button>
            <button type="submit" className="bg-[#151716] px-4 py-3 text-white hover:bg-[#586256] disabled:opacity-60">
              {loading ? "მიმდინარეობს…" : "შენახვა"}
            </button>
          </div>
        </fieldset>
      </form>
    </dialog>
  );
}
