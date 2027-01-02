import assert from "node:assert/strict";
import test from "node:test";
import { changedPretty, MOST, PRETTY_AMOUNTS, PRETTY_DEFAULTS, PRETTY_SWITCHES, readPretty } from "./prettySettings";

test("nothing stored, or nonsense, is the look as it was made", () => {
  for (const stored of [null, "", "{", "null", "3", '{"rays":"much","drift":1,"other":2}']) assert.deepEqual(readPretty(stored), PRETTY_DEFAULTS);
});

test("amounts stay within their slider", () => {
  const { rays, clouds, haze } = readPretty('{"rays":-1,"clouds":99,"haze":0.3}');
  assert.deepEqual([rays, clouds, haze], [0, MOST, 0.3]);
});

test("only what was changed is stored, and reads back the same", () => {
  const settings = { ...PRETTY_DEFAULTS, rays: 0, drift: true };
  assert.deepEqual(changedPretty(settings), { rays: 0, drift: true });
  assert.deepEqual(readPretty(JSON.stringify(changedPretty(settings))), settings);
});

test("every setting has a control", () => {
  assert.deepEqual([...PRETTY_AMOUNTS, ...PRETTY_SWITCHES].map(({ id }) => id).sort(), Object.keys(PRETTY_DEFAULTS).sort());
});
