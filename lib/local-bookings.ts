export const bookingsKey = "nail-studio-my-bookings";

export interface LocalBooking {
  services: string[];
  specialist: string;
  date: string;
  start: string;
  end: string;
  bookingId?: string;
  cancellationToken?: string;
}

// Compare the studio's minute-precision wall times, independent of the device zone.
const clock = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Tbilisi",
  year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const time = /^([01]\d|2[0-3]):[0-5]\d$/;

export function bookingKey(visit: LocalBooking) {
  return JSON.stringify([visit.date, visit.start, visit.specialist]);
}

function retained(now: number, addition?: LocalBooking, remove?: (id: string, token: string) => boolean) {
  const raw = localStorage.getItem(bookingsKey);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw ?? "[]");
  } catch {
    parsed = [];
  }
  const entries = Array.isArray(parsed) ? parsed : [];
  if (addition) entries.push(addition);
  const cutoff = clock.format(now - 24 * 60 * 60 * 1000);
  const unique = new Map<string, LocalBooking>();
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    const { services, specialist, date, start, end } = entry;
    if (!Array.isArray(services) || !services.length ||
        !services.every((name) => typeof name === "string" && name.trim()) ||
        typeof specialist !== "string" || !specialist.trim() ||
        typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date ||
        typeof start !== "string" || typeof end !== "string" ||
        !time.test(start) || !time.test(end) || start >= end || date + " " + end <= cutoff) continue;

    // Allowlist fields even if an object with additional properties is passed in.
    const visit: LocalBooking = { services, specialist, date, start, end };
    const { bookingId, cancellationToken } = entry;
    if (typeof bookingId === "string" &&
        /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(bookingId) &&
        typeof cancellationToken === "string" && /^[\da-f]{64}$/.test(cancellationToken)) {
      if (remove?.(bookingId, cancellationToken)) continue;
      visit.bookingId = bookingId;
      visit.cancellationToken = cancellationToken;
    }
    unique.set(bookingKey(visit), visit);
  }
  const visits = Array.from(unique.values()).sort((a, b) =>
    (a.date + a.start).localeCompare(b.date + b.start)
  );
  if (!visits.length) {
    if (raw !== null) localStorage.removeItem(bookingsKey);
  } else {
    const serialized = JSON.stringify(visits);
    if (serialized !== raw) localStorage.setItem(bookingsKey, serialized);
  }
  return visits;
}

function removeMatching(matches: (id: string, token: string) => boolean) {
  try {
    let changed = false;
    retained(Date.now(), undefined, (id, token) => {
      if (!matches(id, token)) return false;
      changed = true;
      return true;
    });
    if (changed) window.dispatchEvent(new Event(bookingsKey));
    return true;
  } catch {
    return false;
  }
}

export function removeCancelledBooking(bookingId: string) {
  return removeMatching((id) => id === bookingId);
}

// Return a deferred update so the refresh queue can discard superseded reads.
export async function validateLocalBookings(
  request: (pairs: { booking_id: string; token: string }[]) => Promise<unknown>
) {
  const skip = () => {};
  const pairs = readLocalBookings().flatMap(({ bookingId, cancellationToken }) =>
    bookingId && cancellationToken ? [{ booking_id: bookingId, token: cancellationToken }] : []
  );
  if (!pairs.length || pairs.length > 256) return skip;

  try {
    const valid = await request(pairs);
    if (!Array.isArray(valid) || valid.length !== pairs.length ||
        !valid.every((value) => typeof value === "boolean")) return skip;

    const invalid = pairs.filter((_, index) => valid[index] === false);
    if (!invalid.length) return skip;
    return () => {
      // Re-read storage so a new booking or replacement token survives a late response.
      removeMatching((id, token) =>
        invalid.some((pair) => pair.booking_id === id && pair.token === token)
      );
    };
  } catch {
    // Offline or unavailable RPC: retry on the next signal, never on a timer.
    return skip;
  }
}

export function saveLocalBooking(visit: LocalBooking) {
  try {
    retained(Date.now(), visit);
    window.dispatchEvent(new Event(bookingsKey));
  } catch {
    // Disabled or full storage must not interrupt a successful reservation.
  }
}

export function readLocalBookings(now = Date.now()) {
  const current = clock.format(now);
  try {
    return retained(now).map((visit) => ({
      ...visit,
      upcoming: visit.date + " " + visit.start > current,
      past: visit.date + " " + visit.end <= current,
    }));
  } catch {
    return [];
  }
}
