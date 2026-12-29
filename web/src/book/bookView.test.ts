import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bookShape, bookStep, facingWidth } from "./bookView";

describe("book view", () => {
  it("fits more columns on wider screens and at smaller sizes", () => {
    assert.equal(bookShape("pictures", 2, 900, 700).columns, 5);
    assert.equal(bookShape("pictures", 2, 900, 700).rows, 3);
    assert.equal(bookShape("pictures", 0, 900, 700).columns, 8);
    assert.equal(bookShape("pictures", 4, 900, 700).columns, 2);
    assert.equal(bookShape("pictures", 2, 300, 200).columns, 2, "never fewer than two at the usual size");
    assert.equal(bookShape("pictures", 4, 300, 200).columns, 1, "the largest may fill the width");
    assert.deepEqual(bookShape("list", 2, 900, 700), { columns: 2, rowHeight: 92, rows: 6 });
    assert.deepEqual(bookShape("list", 2, 500, 50), { columns: 1, rowHeight: 92, rows: 1 }, "at least one row");
  });

  it("keeps both sides of the divider usable", () => {
    assert.equal(facingWidth(500, 1400), 500);
    assert.equal(facingWidth(50, 1400), 240);
    assert.equal(facingWidth(1390, 1400), 1140);
  });

  it("moves by arrows inside the grid and goes a screen at a time", () => {
    const columns = 4;
    const perPage = 12;
    assert.equal(bookStep(5, 40, "ArrowRight", columns, perPage), 6);
    assert.equal(bookStep(5, 40, "ArrowDown", columns, perPage), 9);
    assert.equal(bookStep(11, 40, "ArrowRight", columns, perPage), 12, "the end of a row goes on to the next");
    assert.equal(bookStep(1, 40, "ArrowUp", columns, perPage), null, "nothing above the first row");
    assert.equal(bookStep(5, 40, "PageDown", columns, perPage), 17);
    assert.equal(bookStep(29, 40, "PageDown", columns, perPage), 39, "stops at the last stamp");
    assert.equal(bookStep(17, 40, "PageUp", columns, perPage), 5);
    assert.equal(bookStep(3, 40, "PageUp", columns, perPage), 0, "and at the first");
    assert.equal(bookStep(7, 40, "Home", columns, perPage), 0);
    assert.equal(bookStep(7, 40, "End", columns, perPage), 39);
    assert.equal(bookStep(0, 0, "ArrowRight", columns, perPage), null);
    assert.equal(bookStep(0, 40, "x", columns, perPage), null);
  });
});
