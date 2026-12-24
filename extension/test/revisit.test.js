/** Which old save is turned up today (engine/revisit.js). */
import test from "node:test";
import assert from "node:assert/strict";

import { dayOf, pick } from "../engine/revisit.js";

const now = new Date(2026, 11, 25, 9, 30);
const at = (y, m, d) => new Date(y, m - 1, d, 20, 15).getTime() / 1000;
const saves = [
  { id: "a", savedAt: at(2025, 12, 25) },
  { id: "b", savedAt: at(2023, 12, 25) },
  { id: "c", savedAt: at(2024, 3, 2) },
  { id: "d", savedAt: at(2026, 12, 20) },
];

test("what was saved on this day comes first, the longest ago of it", () => {
  assert.deepEqual(pick(saves, { now }), { item: saves[1], years: 3 });
  assert.deepEqual(pick(saves, { now, passed: ["b"] }), { item: saves[0], years: 1 });
  assert.deepEqual(pick(saves, { now, passed: ["a", "b"] }), { item: saves[2], years: 0 });
  assert.equal(pick(saves, { now, passed: ["a", "b", "c"] }), null, "last week's is not old yet");
});

test("nothing learned or muted, and a scanned save's day of arrival is no anniversary", () => {
  const rows = [
    { id: "a", savedAt: at(2025, 12, 25), status: "digested" },
    { id: "b", savedAt: at(2024, 12, 25), status: "muted" },
    { id: "c", savedAt: at(2025, 12, 25), imported: true },
  ];
  assert.deepEqual(pick(rows, { now }), { item: rows[2], years: 0 });
  assert.deepEqual(pick([{ id: "x", savedAt: now / 1000, imported: true }], { now }).years, 0, "it was there before us: old");
});

test("the draw holds all day, and is another one tomorrow", () => {
  const many = Array.from({ length: 60 }, (_, n) => ({ id: `save:${n}`, savedAt: at(2025, 1 + (n % 11), 1 + (n % 9)) }));
  const morning = pick(many, { now }).item.id;
  assert.equal(pick([...many].reverse(), { now: new Date(2026, 11, 25, 23, 50) }).item.id, morning);
  const week = new Set([26, 27, 28, 29, 30, 31].map((d) => pick(many, { now: new Date(2026, 11, d) }).item.id));
  assert.ok(week.size >= 5, `a week draws ${week.size} different ones`);
  assert.equal(dayOf(now), "2026-12-25");
});
