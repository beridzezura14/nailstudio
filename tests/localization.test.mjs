import assert from "node:assert/strict";
import { test } from "node:test";
import { createTranslator } from "next-intl";
import ka from "../messages/ka.json" with { type: "json" };
import en from "../messages/en.json" with { type: "json" };
import { basePath, localizedPath, calendarLabels, displayDate, durationLabel, pageCopy, translated } from "../lib/locale.ts";
import { getBookingErrorMessage } from "../lib/booking-errors.ts";

test("KA and EN have matching, renderable messages", () => {
  assert.deepEqual(Object.keys(ka).sort(), Object.keys(en).sort());
  for (const [locale, messages] of Object.entries({ ka, en })) {
    const t = createTranslator({ locale, messages, onError(error) { throw error; } });
    for (const [key, message] of Object.entries(messages)) {
      const values = Object.fromEntries([...message.matchAll(/\{(\w+)[},]/g)].map(([, name]) => [name, 2]));
      assert.ok(t(key, values).trim(), key);
    }
    assert.equal(displayDate("2027-01-15", t), locale === "ka" ? "15 იანვარი, 2027" : "15 January 2027");
    assert.equal(calendarLabels(t).months.length, 12);
    assert.equal(calendarLabels(t).weekdays.length, 7);
    assert.equal(durationLabel(t, 90), locale === "ka" ? "1სთ 30წთ" : "1 hr 30 min");
    assert.equal(getBookingErrorMessage(t, { code: "23P01", message: "" }), messages.bookingConflict);
    assert.equal(pageCopy("/about", messages).description, messages.aboutDescription);
  }
});

test("public links retain paths, fragments and default Georgian URLs", () => {
  for (const path of ["/", "/gallery", "/about"]) {
    assert.equal(localizedPath(path, "ka"), path);
    assert.equal(basePath(localizedPath(path, "en")), path);
  }
  assert.equal(localizedPath("/#services", "en"), "/en#services");
  assert.equal(localizedPath("/admin/login", "en"), "/admin/login");
  assert.equal(localizedPath("#contact", "en"), "#contact");
});

test("English catalog values are optional and never replace Georgian originals", () => {
  for (const missing of [undefined, null, "", "   "]) {
    assert.equal(translated("en", "ნინო", missing), "ნინო");
  }
  assert.equal(translated("en", "ნინო", " Nino "), "Nino");
  assert.equal(translated("ka", "ნინო", "Nino"), "ნინო");
});
