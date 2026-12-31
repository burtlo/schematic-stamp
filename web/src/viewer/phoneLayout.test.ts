import assert from "node:assert/strict";
import test from "node:test";
import { afterHandle } from "./phoneLayout";

test("the handle gives the panel the screen and takes it back, tapped or dragged", () => {
  assert.equal(afterHandle(false, 0), "tall");
  assert.equal(afterHandle(true, 3), "half");
  assert.equal(afterHandle(false, -80), "tall");
  assert.equal(afterHandle(true, -80), "tall");
  assert.equal(afterHandle(true, 80), "half");
  assert.equal(afterHandle(false, 80), "away");
});
