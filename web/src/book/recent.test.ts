import assert from "node:assert/strict";
import test from "node:test";
import { addRecent, readRecent, RECENT_COUNT } from "./recent";
import { newest, pickSome } from "./startPage";
import type { Stamp } from "./stampBook";

test("a stamp opened again moves to the front, and stands for the other palettes of its build", () => {
  assert.deepEqual(addRecent(["a", "b", "c"], "b"), ["b", "a", "c"]);
  assert.deepEqual(addRecent(["red", "b"], "blue", (id) => id === "red"), ["blue", "b"]);
  const many = Array.from({ length: 40 }, (_, i) => `s${i}`);
  assert.equal(addRecent(many, "new").length, RECENT_COUNT);
});

test("what cannot be read counts as nothing opened yet", () => {
  for (const kept of [null, "{", "5", '{"a":1}']) assert.deepEqual(readRecent({ getItem: () => kept }), []);
  assert.deepEqual(readRecent({ getItem: () => '["a",3,"b"]' }), ["a", "b"]);
});

test("the day's picks stay the same all day, differ, and never run out of range", () => {
  const all = Array.from({ length: 50 }, (_, i) => i);
  assert.deepEqual(pickSome(all, 12, 7), pickSome(all, 12, 7));
  assert.notDeepEqual(pickSome(all, 12, 7), pickSome(all, 12, 8));
  assert.equal(new Set(pickSome(all, 12, 7)).size, 12);
  assert.equal(pickSome(all, 99, 7).length, 50);
  assert.deepEqual(pickSome([], 3, 7), []);
});

test("one large pack does not fill the row of new stamps", () => {
  const stamp = (id: string, category: string, added: number) => ({ id, category, added }) as Stamp;
  const pack = Array.from({ length: 9 }, (_, i) => stamp(`h${i}`, "houses", 100 + i));
  assert.deepEqual(newest([stamp("r", "rings", 5), ...pack], 6).map(({ id }) => id), ["h8", "h7", "r"]);
});
