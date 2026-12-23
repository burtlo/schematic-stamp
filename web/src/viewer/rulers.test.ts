import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { RULER_GAP, rulerLayout, rulerMarks } from "./rulers";

const labels = (size: number) => rulerMarks(size).filter((mark) => mark.label).map((mark) => mark.at);

describe("rulers", () => {
  it("has a tick for every block edge, longer every 5 and 10 and at the end", () => {
    const marks = rulerMarks(12);
    assert.equal(marks.length, 13);
    assert.deepEqual(marks.filter((m) => m.tick === "ten").map((m) => m.at), [0, 10, 12]);
    assert.deepEqual(marks.filter((m) => m.tick === "five").map((m) => m.at), [5]);
  });

  it("numbers every block in a small build, fewer in a big one, and always the size", () => {
    assert.deepEqual(labels(3), [0, 1, 2, 3]);
    assert.deepEqual(labels(24), [0, 5, 10, 15, 20, 24]);
    assert.deepEqual(labels(21), [0, 5, 10, 15, 21], "20 would run into 21");
    assert.deepEqual(labels(100), [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100]);
    assert.deepEqual(labels(130), [0, 25, 50, 75, 100, 130]);
  });

  it("lies one block outside the build on all four sides and points away from it", () => {
    const [width, length] = [6, 4];
    const { thin, thick, labels: numbers } = rulerLayout(width, length);
    const all = [...thin, ...thick];
    for (let i = 0; i < all.length; i += 2) {
      const [x, z] = [all[i], all[i + 1]];
      const outside = x <= -RULER_GAP || x >= width + RULER_GAP || z <= -RULER_GAP || z >= length + RULER_GAP;
      assert.ok(outside, `${x},${z}`);
    }
    assert.equal(numbers.filter((label) => label.text === "X").length, 2);
    assert.equal(numbers.filter((label) => label.text === "Z").length, 2);
    assert.equal(numbers.length, 2 * (7 + 5) + 4);
  });
});
