import assert from "node:assert/strict";
import test from "node:test";
import { aboveKeyboard, afterHandle } from "./phoneLayout";

test("the handle gives the panel the screen and takes it back, tapped or dragged", () => {
  assert.equal(afterHandle(false, 0), "tall");
  assert.equal(afterHandle(true, 3), "half");
  assert.equal(afterHandle(false, -80), "tall");
  assert.equal(afterHandle(true, -80), "tall");
  assert.equal(afterHandle(true, 80), "half");
  assert.equal(afterHandle(false, 80), "away");
});

test("a keyboard leaves the part of the page above it; a browser's bar or zooming in is no keyboard", () => {
  assert.deepEqual(aboveKeyboard(760, { height: 402.4, offsetTop: 60, scale: 1 }), { top: 60, height: 402 });
  assert.equal(aboveKeyboard(760, { height: 700, offsetTop: 0, scale: 1 }), null);
  assert.equal(aboveKeyboard(760, { height: 380, offsetTop: 0, scale: 2 }), null);
});
