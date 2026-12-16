import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { topCorner } from "./blockCallout";

describe("topCorner", () => {
  it("picks the corner highest on screen", () => {
    assert.deepEqual(topCorner([[10, 50], [30, 20], [60, 40]]), [30, 20]);
  });
  it("takes the rightmost of corners level on screen", () => {
    assert.deepEqual(topCorner([[10, 20], [40, 20.3], [25, 60]]), [40, 20.3]);
  });
});
