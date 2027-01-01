import assert from "node:assert/strict";
import { test } from "node:test";
import { addFloor, placeFloor } from "./floorPicker";

const floors = [{ base: 1, name: "1" }, { base: 8, name: "2" }];

test("a floor goes as near to where it is put as the floors next to it allow", () => {
  const bases = (at: number, base: number) => placeFloor(floors, at, base, 14).map((floor) => floor.base);
  assert.deepEqual(bases(1, 6), [1, 6]);
  assert.deepEqual(bases(1, 0), [1, 3]);
  assert.deepEqual(bases(1, 40), [1, 12]);
  assert.deepEqual(bases(0, 9), [6, 8]);
  assert.equal(placeFloor(floors, 1, 8, 14), floors);
});

test("another floor goes above the one looked at, or else in the largest gap", () => {
  assert.deepEqual(addFloor(floors, 0, 14)?.floors, [floors[0], { base: 5, name: "3" }, floors[1]]);
  const low = [{ base: 1, name: "1" }, { base: 3, name: "2" }];
  assert.deepEqual(addFloor(low, 0, 13), { floors: [...low, { base: 8, name: "3" }], at: 2 });
  assert.equal(addFloor(low, 0, 5), null);
});
