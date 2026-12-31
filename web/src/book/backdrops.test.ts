import assert from "node:assert/strict";
import test from "node:test";
import { placeBackdrop, readBackdrops, setBackdrop, stampBackdrop, type Backdrops } from "./backdrops";

const barrel = { id: "b", category: "barrels", tags: ["Interior", "cellar"] };
const kept = { collections: [{ id: "castle", name: "Castle", ids: ["b"] }, { id: "yard", name: "Yard", ids: ["b"] }], favorites: ["b"], here: "" };
const set = (colors: Backdrops["colors"], on = true): Backdrops => ({ on, colors });

test("a stamp takes the colour of what says most about it", () => {
  assert.equal(stampBackdrop(set({}), barrel, kept), "sky");
  assert.equal(stampBackdrop(set({ all: "stone" }), barrel, kept), "stone");
  assert.equal(stampBackdrop(set({ all: "stone", barrels: "clay" }), barrel, kept), "clay");
  assert.equal(stampBackdrop(set({ barrels: "clay", "tag:interior": "honey" }), barrel, kept), "honey");
  assert.equal(stampBackdrop(set({ "tag:interior": "honey", "c:yard": "rose" }), barrel, kept), "rose");
  assert.equal(stampBackdrop(set({ "c:yard": "rose" }), { ...barrel, id: "other" }, kept), "sky");
});

test("in a collection its own colour wins", () => {
  const colors = { "c:castle": "teal", "c:yard": "rose" } as const;
  assert.equal(stampBackdrop(set(colors), barrel, kept), "teal");
  assert.equal(stampBackdrop(set(colors), barrel, { ...kept, here: "c:yard" }), "rose");
});

test("switched off, every picture is on the sky again and the colours are kept", () => {
  const off = set({ barrels: "clay" }, false);
  assert.equal(stampBackdrop(off, barrel, kept), "sky");
  assert.equal(placeBackdrop(off, "barrels"), "sky");
  assert.equal(setBackdrop(off, "boats", "rose").on, true);
  assert.deepEqual(setBackdrop(set({ barrels: "clay" }), "barrels", null).colors, {});
});

test("what is stored wrong is left out", () => {
  const read = (text: string | null) => readBackdrops({ getItem: () => text });
  assert.deepEqual(read(null), { on: true, colors: {} });
  assert.deepEqual(read("{nope"), { on: true, colors: {} });
  assert.deepEqual(read('{"on":false,"colors":{"barrels":"clay","boats":"plaid"}}'), { on: false, colors: { barrels: "clay" } });
});
