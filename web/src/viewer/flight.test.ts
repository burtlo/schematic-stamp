import assert from "node:assert/strict";
import { test } from "node:test";
import { placeAt, spotOf } from "./flight";

test("a picture in a wide frame is its middle square", () => {
  assert.deepEqual(spotOf({ left: 100, top: 50, width: 300, height: 200 }), { x: 250, y: 150, size: 200 });
});

test("a square is moved by its corner and scaled to the spot", () => {
  assert.equal(placeAt({ x: 250, y: 150, size: 200 }, 400), "translate(150px, 50px) scale(0.5)");
});
