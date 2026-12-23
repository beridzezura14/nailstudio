import assert from "node:assert/strict";
import { test } from "node:test";
import { createRefresh } from "../lib/booking-refresh.ts";
import {
  bookingsKey, readLocalBookings, removeCancelledBooking, saveLocalBooking, validateLocalBookings,
} from "../lib/local-bookings.ts";

const legacy = { services: ["A"], specialist: "S", date: "2099-01-01", start: "10:00", end: "10:30" };
const first = { ...legacy, specialist: "T", bookingId: crypto.randomUUID(), cancellationToken: "a".repeat(64) };
const second = { ...first, specialist: "U", bookingId: crypto.randomUUID(), cancellationToken: "b".repeat(64) };

function setup(t) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const storage = new Map();
  globalThis.localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  };
  globalThis.window = Object.assign(new EventTarget(), { setTimeout, clearTimeout });
  t.after(() => { delete globalThis.localStorage; delete globalThis.window; });
  return async (ms) => {
    t.mock.timers.tick(ms);
    await new Promise((resolve) => setImmediate(resolve));
  };
}

test("one credentials-only batch, legacy entries skipped, one list and badge update", async (t) => {
  setup(t);
  saveLocalBooking(legacy);
  let requests = 0;
  const check = async (pairs) => {
    requests++;
    assert.deepEqual(pairs, [first, second].map((v) => ({ booking_id: v.bookingId, token: v.cancellationToken })));
    return [false, true];
  };
  (await validateLocalBookings(check))();
  assert.equal(requests, 0);
  saveLocalBooking(first);
  saveLocalBooking(second);
  let updates = 0;
  window.addEventListener(bookingsKey, () => updates++);
  (await validateLocalBookings(check))();
  assert.equal(requests, 1);
  assert.equal(updates, 1);
  assert.deepEqual(readLocalBookings().map((v) => v.specialist), ["S", "U"]);
  assert.equal(readLocalBookings().filter((v) => v.upcoming).length, 2);
  removeCancelledBooking(second.bookingId);
  assert.equal(updates, 2);
  assert.equal(readLocalBookings()[0].specialist, legacy.specialist);
});

test("network, RPC and malformed results never delete or trigger polling", async (t) => {
  const tick = setup(t);
  saveLocalBooking(first);
  let count = 0;
  const refresh = createRefresh(() => validateLocalBookings(async () => {
    count++;
    throw new Error("offline");
  }));
  refresh();
  await tick(150);
  await tick(60000);
  assert.equal(count, 1);
  for (const response of [null, [], [false, false], ["false"], { error: "RPC unavailable" }]) {
    (await validateLocalBookings(async () => response))();
  }
  assert.equal(readLocalBookings()[0].bookingId, first.bookingId);
  refresh.dispose();
});

test("concurrent events discard obsolete results and late responses preserve replacement credentials", async (t) => {
  const tick = setup(t);
  saveLocalBooking(first);
  const pending = [];
  const refresh = createRefresh(() => validateLocalBookings(() =>
    new Promise((resolve) => pending.push(resolve))
  ));
  refresh();
  refresh();
  await tick(150);
  refresh();
  refresh();
  await tick(500);
  assert.equal(pending.length, 1);
  pending[0]([false]);
  await tick(0);
  await tick(150);
  assert.equal(pending.length, 2);
  assert.equal(readLocalBookings().length, 1);
  saveLocalBooking({ ...first, cancellationToken: "c".repeat(64) });
  saveLocalBooking(second);
  pending[1]([false]);
  await tick(0);
  assert.equal(readLocalBookings().length, 2);
  refresh.dispose();
});

test("a valid completed visit stays until 24 hours after its Tbilisi end time", async (t) => {
  setup(t);
  saveLocalBooking(first);
  (await validateLocalBookings(async () => [true]))();
  assert.equal(readLocalBookings(Date.parse("2099-01-02T06:29:59Z"))[0].past, true);
  assert.equal(readLocalBookings(Date.parse("2099-01-02T06:30:00Z")).length, 0);
});
