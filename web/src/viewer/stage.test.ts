import assert from "node:assert/strict";
import test from "node:test";
import { GROUND_RADIUS, stageFor, stepBack, tiltWithin } from "./stage";

test("a small build keeps the usual ground and shadow", () => {
  for (const extent of [0, 5, 35]) {
    const { ground, shadow, near, far } = stageFor(extent);
    assert.deepEqual([ground, shadow, near, far], [GROUND_RADIUS, 24, 0.1, Math.max(500, extent * 24)]);
  }
});

test("a big build stands on ground wider than it is, inside its shadow box, in sight from as far as the zoom goes", () => {
  for (const extent of [60, 90, 200, 600]) {
    const { ground, shadow, shadowDepth, near, far } = stageFor(extent);
    assert.ok(ground >= extent);
    assert.ok(shadow > extent / 2);
    assert.ok(shadowDepth > 2 * shadow);
    assert.ok(far > extent * 1.15 * 6 * 3 + ground, "the ground's far edge shows at the farthest zoom on the narrowest screen");
    assert.ok(near <= 0.5);
  }
});

test("the camera never tips over the top or under the ground", () => {
  const lowest = Math.PI * 0.495;
  assert.equal(tiltWithin(-0.2, lowest), 0.01);
  assert.equal(tiltWithin(3, lowest), lowest);
  assert.equal(tiltWithin(1, lowest), 1);
});

test("a view taller than it is wide stands farther back, up to a limit", () => {
  assert.equal(stepBack(1.6, 45), 1);
  assert.equal(stepBack(Number.NaN, 45), 1);
  const half = stepBack(0.5, 45);
  assert.ok(half > 1.7 && half < 2);
  assert.equal(stepBack(0.01, 45), 3);
});
