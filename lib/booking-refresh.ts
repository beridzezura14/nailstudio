import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useState } from "react";

// Slot cutoffs and in-progress labels change even when the database is idle.
export function useBookingClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer: number;
    function tick() {
      setNow(new Date());
      timer = window.setTimeout(tick, 60000 - Date.now() % 60000);
    }
    timer = window.setTimeout(tick, 60000 - Date.now() % 60000);
    return () => window.clearTimeout(timer);
  }, []);
  return now;
}

// One queue per dataset. A change during a read invalidates its result and
// schedules exactly one trailing read, even if several rows changed.
export function createRefresh(
  load: (signal: AbortSignal) => Promise<() => void>,
  onError?: () => void
) {
  const controller = new AbortController();
  let timer: number | undefined;
  let busy = false;
  let dirty = false;

  async function run() {
    timer = undefined;
    busy = true;
    dirty = false;
    try {
      const apply = await load(controller.signal);
      if (!dirty && !controller.signal.aborted) apply();
    } catch {
      if (!dirty && !controller.signal.aborted) {
        onError?.();
        timer = window.setTimeout(run, 5000);
      }
    } finally {
      busy = false;
      if (dirty) request();
    }
  }

  function request() {
    if (controller.signal.aborted) return;
    dirty = true;
    if (busy) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(run, 120);
  }

  return Object.assign(request, {
    poll() {
      if (!busy && timer === undefined) request();
    },
    dispose() {
      window.clearTimeout(timer);
      controller.abort();
    },
  });
}

let channelId = 0;

export function watchBookingChannel(
  supabase: Pick<SupabaseClient, "channel" | "removeChannel">,
  topic: string,
  bind: (channel: RealtimeChannel) => RealtimeChannel,
  refresh: () => void,
  poll: () => void,
  onFocus = refresh
) {
  let closed = false;
  let subscribed = false;
  let interval: number | undefined;
  let reconnect: number | undefined;
  let channel: RealtimeChannel;

  function fallback() {
    if (closed || interval !== undefined) return;
    poll();
    interval = window.setInterval(poll, 5000);
  }

  function online() {
    if (subscribed) {
      window.clearInterval(interval);
      interval = undefined;
    }
    refresh();
  }

  function connect() {
    // A previous instance may still be leaving during a fast remount.
    const current = bind(supabase.channel(`${topic}-${++channelId}`));
    channel = current;
    current.subscribe((status) => {
      if (closed || current !== channel) return;
      window.clearTimeout(initial);
      subscribed = status === "SUBSCRIBED";
      if (subscribed) {
        window.clearTimeout(reconnect);
        online();
      } else {
        fallback();
        // Errors and timeouts are retried by the SDK. A closed channel is gone.
        if (status === "CLOSED") {
          window.clearTimeout(reconnect);
          reconnect = window.setTimeout(connect, 5000);
        }
      }
    });
  }

  // Normally subscribe before reading, so the initial snapshot has no gap.
  const initial = window.setTimeout(fallback, 1000);
  connect();
  window.addEventListener("focus", onFocus);
  window.addEventListener("offline", fallback);
  window.addEventListener("online", online);
  return () => {
    closed = true;
    window.clearTimeout(initial);
    window.clearTimeout(reconnect);
    window.clearInterval(interval);
    window.removeEventListener("focus", onFocus);
    window.removeEventListener("offline", fallback);
    window.removeEventListener("online", online);
    void supabase.removeChannel(channel);
  };
}
