"use client";

import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { createPortal } from "react-dom";
import type { BookingNotice } from "@/lib/booking-notifications";

const soundKey = "nail-studio-admin-booking-sound";
const dateLabel = new Intl.DateTimeFormat("ka-GE", {
  timeZone: "Asia/Tbilisi", day: "numeric", month: "long", year: "numeric",
});

function chime(context: AudioContext | null) {
  if (context?.state !== "running") return;
  try {
    const tone = context.createOscillator();
    const volume = context.createGain();
    const start = context.currentTime;
    tone.frequency.value = 740;
    volume.gain.setValueAtTime(0, start);
    volume.gain.linearRampToValueAtTime(0.0675, start + 0.015);
    volume.gain.exponentialRampToValueAtTime(0.0001, start + 0.32);
    tone.connect(volume).connect(context.destination);
    tone.start(start);
    tone.stop(start + 0.33);
  } catch {
    // Visual notifications remain available if audio output is blocked.
  }
}

export interface BookingNotificationHandle {
  show: (changes: BookingNotice[]) => void;
}

interface Props {
  ref: Ref<BookingNotificationHandle>;
  services: { id: string; title: string }[];
  specialists: { id: string; name: string }[];
}

export default function BookingNotifications({ ref, services, specialists }: Props) {
  const [items, setItems] = useState<BookingNotice[]>([]);
  const [sound, setSound] = useState(() => {
    try {
      return localStorage.getItem(soundKey) !== "off";
    } catch {
      return true;
    }
  });
  const audio = useRef<AudioContext | null>(null);
  const unlock = useCallback(() => {
    try {
      audio.current ??= new AudioContext();
      if (audio.current.state !== "running") void audio.current.resume().catch(() => {});
    } catch {
      // Some browsers require a later user gesture or have no Web Audio support.
    }
  }, []);

  useEffect(() => {
    if (!sound) return;
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
      void audio.current?.close().catch(() => {});
      audio.current = null;
    };
  }, [sound, unlock]);

  useImperativeHandle(ref, () => ({
    show(changes) {
      setItems((current) => [...changes, ...current]);
      if (sound) chime(audio.current);
    },
  }), [sound]);

  const dismiss = useCallback((key: string) => {
    setItems((current) => current.filter((item) => item.key !== key));
  }, []);

  function toggleSound() {
    if (!sound) unlock();
    setSound(!sound);
    try {
      localStorage.setItem(soundKey, sound ? "off" : "on");
    } catch {
      // The preference still works for this session.
    }
  }

  return (
    <>
      <button
        type="button"
        aria-label="ჯავშნების შეტყობინებების ხმა"
        aria-pressed={sound}
        title={sound ? "ხმის გამორთვა" : "ხმის ჩართვა"}
        onClick={toggleSound}
        className="mr-2 grid w-10 place-items-center border border-[#dfe6d8] text-[#586256] transition-colors hover:border-[#151716] aria-pressed:bg-[#eef2ea]"
      >
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 9h4l5-4v14l-5-4H3z" />
          <path d={sound ? "M16 8a6 6 0 0 1 0 8M19 5a10 10 0 0 1 0 14" : "m16 10 5 5m0-5-5 5"} />
        </svg>
      </button>
      {items.length > 0 && createPortal(
        <div className="fixed top-20 right-4 z-[135] grid max-h-[calc(100dvh-6rem)] w-[calc(100%-2rem)] max-w-sm gap-2 overflow-y-auto overscroll-contain sm:right-6">
          {items.map((item) => (
            <BookingToast
              key={item.key}
              item={item}
              services={item.serviceIds.map((id) => services.find((s) => s.id === id)?.title).filter(Boolean).join(", ")}
              specialist={specialists.find((s) => s.id === item.specialistId)?.name}
              dismiss={dismiss}
            />
          ))}
        </div>,
        document.body
      )}
    </>
  );
}

function BookingToast({ item, services, specialist, dismiss }: {
  item: BookingNotice;
  services: string;
  specialist?: string;
  dismiss: (key: string) => void;
}) {
  useEffect(() => {
    const timer = window.setTimeout(() => dismiss(item.key), 8000);
    return () => window.clearTimeout(timer);
  }, [dismiss, item.key]);

  const created = item.kind === "created";
  const title = created ? "ახალი ჯავშანი" : "ჯავშანი გაუქმდა";
  return (
    <article
      role="status"
      className={`relative border border-l-4 px-4 py-3 text-sm leading-5 break-words transition duration-200 motion-reduce:transition-none starting:translate-x-3 starting:opacity-0 ${
        created ? "border-green-200 border-l-green-600 bg-green-50 text-green-900"
          : "border-red-200 border-l-red-600 bg-red-50 text-red-900"
      }`}
    >
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-xs font-black">
          <span className="size-2 rounded-full bg-current" aria-hidden="true" />
          {title}
        </h3>
        <button type="button" aria-label="შეტყობინების დახურვა" onClick={() => dismiss(item.key)}
          className="-m-2 grid size-9 place-items-center text-xl hover:bg-black/5">×</button>
      </div>
      <p className="mt-2 font-black text-[#151716]">{item.customer}</p>
      <p className="text-[#343a33]">{services || "სერვისი არ არის მითითებული"}</p>
      <p className="text-xs text-[#454d43]">სპეციალისტი · {specialist || "არ არის მითითებული"}</p>
      <p className="mt-2 border-t border-black/10 pt-2 text-xs font-bold tabular-nums">
        {dateLabel.format(new Date(item.date))} · {item.time}
      </p>
    </article>
  );
}
