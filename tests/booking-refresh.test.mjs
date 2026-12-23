// node --experimental-strip-types --test tests/booking-refresh.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { createRefresh, watchBookingChannel } from "../lib/booking-refresh.ts";

function clock(t) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  globalThis.window = Object.assign(new EventTarget(), {
    setTimeout, clearTimeout, setInterval, clearInterval,
  });
  t.after(() => { delete globalThis.window; });
  return async (ms) => {
    t.mock.timers.tick(ms);
    await Promise.resolve();
  };
}

test("row bursts coalesce and events during a read force just one fresh snapshot", async (t) => {
  const tick = clock(t);
  const reads = [];
  const applied = [];
  const request = createRefresh((signal) =>
    new Promise((resolve) => reads.push({ signal, resolve }))
  );
  request();
  request();
  request();
  await tick(150);
  request();
  request();
  request.poll();
  await tick(5000);
  assert.equal(reads.length, 1);
  reads[0].resolve(() => applied.push("obsolete"));
  await tick(0);
  await tick(150);
  assert.equal(reads.length, 2);
  reads[1].resolve(() => applied.push("fresh"));
  await tick(0);
  assert.deepEqual(applied, ["fresh"]);
  request();
  await tick(150);
  request.dispose();
  assert.equal(reads[2].signal.aborted, true);
  reads[2].resolve(() => applied.push("unmounted"));
  await tick(5000);
  assert.deepEqual(applied, ["fresh"]);
});

test("a failed read keeps the previous result and retries without another event", async (t) => {
  const tick = clock(t);
  let value = 1;
  let count = 0;
  const request = createRefresh(async () => {
    if (++count === 1) throw new Error("offline");
    return () => { value = 2; };
  });
  request();
  await tick(150);
  assert.equal(value, 1);
  await tick(5000);
  assert.equal(value, 2);
  request();
  request.dispose();
  await tick(5000);
  assert.equal(count, 2);
});

test("focus, disconnect, reconnect, closed channel replacement and unmount", async (t) => {
  const tick = clock(t);
  const statuses = [];
  const removed = [];
  const client = {
    channel: (name) => ({ name, subscribe: (cb) => statuses.push(cb) }),
    removeChannel: (channel) => removed.push(channel.name),
  };
  let reads = 0;
  let polls = 0;
  const stop = watchBookingChannel(client, "test", (channel) => channel,
    () => reads++, () => polls++);
  statuses[0]("SUBSCRIBED");
  await tick(15000);
  assert.equal(polls, 0);
  window.dispatchEvent(new Event("focus"));
  assert.equal(reads, 2);
  statuses[0]("CHANNEL_ERROR");
  statuses[0]("TIMED_OUT");
  await tick(5000);
  assert.equal(polls, 2);
  statuses[0]("SUBSCRIBED");
  await tick(10000);
  assert.equal(polls, 2);
  assert.equal(reads, 3);
  statuses[0]("CLOSED");
  await tick(5000);
  assert.equal(statuses.length, 2);
  statuses[1]("SUBSCRIBED");
  statuses[0]("CHANNEL_ERROR");
  assert.equal(reads, 4);
  statuses[1]("CLOSED");
  stop();
  const previous = polls;
  statuses[1]("SUBSCRIBED");
  window.dispatchEvent(new Event("focus"));
  await tick(10000);
  assert.equal(statuses.length, 2);
  assert.equal(reads, 4);
  assert.equal(polls, previous);
  assert.equal(removed.length, 1);
});
