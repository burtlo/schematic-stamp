import assert from "node:assert/strict";
import { test } from "node:test";
import { sheetGrid } from "./floorSheets";

test("floors lie beside each other in a wide view and below each other in a narrow one", () => {
  const house = { across: 20, down: 20 };
  assert.equal(sheetGrid(2, house, 3, 2).columns, 2);
  assert.equal(sheetGrid(3, house, 3, 0.4).columns, 1);
  assert.equal(sheetGrid(4, house, 3, 1).columns, 2);
  // A long house seen from its long side is stacked.
  assert.equal(sheetGrid(2, { across: 40, down: 12 }, 3, 1).columns, 1);
});

test("no two plans overlap, and all are on the paper", () => {
  const house = { across: 17, down: 9 };
  for (const floors of [1, 2, 3, 4, 5, 7]) for (const aspect of [0.5, 1, 2]) {
    const grid = sheetGrid(floors, house, 3, aspect);
    const places = Array.from({ length: floors }, (_, i) => grid.place(i));
    assert.deepEqual(places[0], [0, 0]);
    places.forEach(([x, y], i) => {
      assert.ok(x + house.across <= grid.across + 1e-9 && y + house.down <= grid.down);
      for (const [x2, y2] of places.slice(0, i)) assert.ok(Math.abs(x - x2) > house.across || Math.abs(y - y2) > house.down);
    });
  }
});
