import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mapGrid } from "./benchMap";

describe("mapGrid", () => {
  it("lets one layer fill the width, up to the largest cell", () => {
    assert.deepEqual(mapGrid(1, { width: 8, length: 6 }, 340), { cols: 1, cell: 42 });
    assert.deepEqual(mapGrid(1, { width: 4, length: 1 }, 340), { cols: 1, cell: 48 });
  });
  it("tiles layers side by side while cells stay big enough", () => {
    assert.deepEqual(mapGrid(2, { width: 4, length: 1 }, 340), { cols: 2, cell: 41 });
    assert.deepEqual(mapGrid(18, { width: 8, length: 6 }, 340, { min: 18 }), { cols: 2, cell: 20 });
  });
  it("never uses more columns than layers", () => {
    assert.equal(mapGrid(3, { width: 2, length: 2 }, 340).cols, 3);
  });
  it("keeps the smallest cell for a schematic wider than the space", () => {
    assert.deepEqual(mapGrid(1, { width: 40, length: 5 }, 340), { cols: 1, cell: 14 });
  });
});
