import assert from "node:assert/strict";
import { test } from "node:test";
import { pictureLook, USUAL_LOOK } from "./pictureAngle";

const degrees = (radians: number) => Math.round((radians * 180) / Math.PI);

test("the view opens a little to the side of the front, whichever side that is", () => {
  assert.deepEqual([0, 1, 2, 3].map((front) => degrees(pictureLook(front, "10×10×10").theta)), [32, 58, 148, -58]);
});

test("each picture is a quarter turn on from the last", () => {
  assert.deepEqual([0, 1, 2, 3].map((picture) => degrees(pictureLook(0, "10×10×10", picture).theta)), [32, 122, -148, -58]);
});

test("a flat build is looked at from higher up", () => {
  assert.equal(degrees(pictureLook(0, "10×10×10").phi), 68);
  assert.equal(degrees(pictureLook(0, "20×1×20").phi), 52);
});

test("a stamp without drawn pictures gets the usual view", () => {
  assert.equal(pictureLook(undefined, "10×10×10"), USUAL_LOOK);
  assert.equal(pictureLook(0, undefined), USUAL_LOOK);
});
