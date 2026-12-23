"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { Session } from "@supabase/supabase-js";
import { isCurrentAdmin } from "@/lib/admin-auth";
import { supabase } from "@/lib/supabase";
import { showToast } from "@/lib/toast";

interface AdminAuthGateProps {
  children: React.ReactNode;
}

export default function AdminAuthGate({ children }: AdminAuthGateProps) {
  const router = useRouter();
  const [session, setSession] = useState<Session | null>(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let revision = 0;
    let timer: ReturnType<typeof setTimeout>;

    const validateSession = (nextSession: Session | null) => {
      clearTimeout(timer);
      const request = ++revision;
      if (!nextSession) {
        setSession(null);
        router.replace("/admin/login");
        setChecking(false);
        return;
      }

      setSession((previous) => previous?.user.id === nextSession.user.id ? previous : null);
      // Wait for the Auth callback to release its lock before making an RPC.
      timer = setTimeout(async () => {
        const allowed = await isCurrentAdmin();
        if (request !== revision) return;
        setSession(allowed ? nextSession : null);
        setChecking(false);
        if (!allowed) {
          showToast("ამ მომხმარებელს ადმინ პანელზე წვდომა არ აქვს.", "error");
          router.replace("/admin/login");
        }
      }, 0);
    };

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      validateSession(nextSession);
    });

    return () => {
      revision++;
      clearTimeout(timer);
      subscription.unsubscribe();
    };
  }, [router]);

  if (checking || !session) {
    return (
      <div className="grid min-h-screen place-items-center bg-[#f7f8f5] px-4 text-[#151716]">
        <div className="border border-[#dfe6d8] bg-white px-6 py-5 text-center shadow-[0_18px_55px_rgba(21,23,22,0.08)]">
          <p className="text-[10px] font-black uppercase tracking-[0.3em] text-[#7b8a67]">
            შემოწმება
          </p>
          <p className="mt-2 text-sm font-black">ადმინ წვდომა მოწმდება...</p>
        </div>
      </div>
    );
  }

  return children;
}
