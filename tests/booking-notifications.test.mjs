import assert from "node:assert/strict";
import { test } from "node:test";
import { createBookingTracker } from "../lib/booking-notifications.ts";
import { createRefresh } from "../lib/booking-refresh.ts";

const row = {
  id: "one", status: "scheduled", client_name: "[OFFLINE] Nino",
  client_phone: "private", booking_date: "2027-04-10",
  start_time: "10:00:00", end_time: "11:00:00", specialist_id: "s",
  service_id: "a", booking_services: [{ service_id: "b", sort_order: 1 }, { service_id: "a", sort_order: 0 }],
};

test("first snapshots, refreshes, sorting, edits and repeated reads are silent", () => {
  const track = createBookingTracker();
  const other = { ...row, id: "two" };
  const edited = { ...row, booking_date: "2027-04-11", specialist_id: "new" };
  assert.deepEqual(track([row, other], 2), []);
  assert.deepEqual(track([other, edited], 2), []);
  assert.deepEqual(track([other, edited], 2), []);
  assert.deepEqual(createBookingTracker()([other, edited], 2), []);
  const [removed] = track([other], 1);
  assert.equal(removed.date, edited.booking_date);
  assert.equal(removed.specialistId, "new");
});

test("one snapshot supports simultaneous additions and removal with ordered services", () => {
  const track = createBookingTracker();
  track([row], 1);
  const added = [{ ...row, id: "two" }, { ...row, id: "three", booking_services: [] }];
  const changes = track(added, 2);
  assert.deepEqual(changes.map((change) => change.key), ["created-two", "created-three", "cancelled-one"]);
  assert.deepEqual(changes[0].serviceIds, ["a", "b"]);
  assert.deepEqual(changes[1].serviceIds, ["a"]);
  assert.equal(changes[2].customer, "Nino");
  assert.equal(changes[2].time, "10:00 – 11:00");
  assert.ok(changes.every((change) => !("client_phone" in change)));
  assert.deepEqual(track(added, 2), []);
});

test("completion, archiving and later deletion never produce cancellations", () => {
  for (const patch of [{ status: "completed" }, { status: "archived" },
    { completed_at: "2027-04-10" }, { archived_at: "2027-04-10" }]) {
    const track = createBookingTracker();
    track([row], 1);
    assert.deepEqual(track([{ ...row, ...patch }], 1), []);
    assert.deepEqual(track([], 0), []);
  }
});

test("empty baselines work, incomplete snapshots cannot imply cancellations", () => {
  const track = createBookingTracker();
  assert.deepEqual(track([], 0), []);
  assert.equal(track([row], 1)[0].kind, "created");
  assert.deepEqual(track([], 2), []);
  assert.deepEqual(track([row], 1), []);
  assert.deepEqual(track([], null), []);
  assert.deepEqual(track([row], 1), []);
  assert.equal(track([], 0)[0].kind, "cancelled");
});

test("the refresh queue excludes failed and superseded responses from comparisons", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  globalThis.window = { setTimeout, clearTimeout };
  t.after(() => { delete globalThis.window; });
  const track = createBookingTracker();
  const changes = [];
  const reads = [];
  const refresh = createRefresh(async () => {
    const rows = await new Promise((resolve, reject) => reads.push({ resolve, reject }));
    return () => changes.push(...track(rows, rows.length));
  });
  const tick = async () => {
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(150);
  };
  refresh();
  await tick();
  reads[0].resolve([row]);
  await tick();
  refresh();
  await tick();
  reads[1].reject(new Error("offline"));
  await tick();
  refresh();
  await tick();
  refresh();
  reads[2].resolve([]);
  await tick();
  reads[3].resolve([row, { ...row, id: "two" }]);
  await tick();
  assert.deepEqual(changes.map((item) => item.key), ["created-two"]);
  refresh.dispose();
});
