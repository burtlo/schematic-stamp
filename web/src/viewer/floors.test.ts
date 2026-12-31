import assert from "node:assert/strict";
import { test } from "node:test";
import { addFloor, moveFloor } from "./floorPicker";
import { readHouse, spaceAt, type Floor } from "./floors";

/** Two floors of 7 by 5 with a roof on, a door and a window below and an open doorway between two rooms. */
function house() {
  const [width, height, length] = [13, 12, 11];
  const palette = ["minecraft:air", "minecraft:stone", "minecraft:oak_door[half=lower]", "minecraft:glass_pane", "minecraft:barrel"];
  const blocks = new Uint16Array(width * height * length);
  const set = (x: number, y: number, z: number, kind: number) => (blocks[(y * length + z) * width + x] = kind);
  for (let y = 0; y <= 10; y++) for (let z = 2; z <= 8; z++) for (let x = 2; x <= 10; x++) {
    const edge = x === 2 || x === 10 || z === 2 || z === 8;
    if (edge || y % 5 === 0) set(x, y, z, 1);
  }
  set(2, 1, 5, 2);
  set(2, 2, 5, 2);
  for (const z of [4, 5]) for (const y of [2, 3]) set(10, y, z, 3);
  // A wall across the upper floor, with a way through.
  for (let y = 6; y < 10; y++) for (let z = 3; z <= 7; z++) if (z !== 5 || y > 7) set(6, y, z, 1);
  set(4, 1, 3, 4);
  return { width, height, length, blocks, palette };
}
const at = (x: number, z: number) => z * 13 + x;

test("finds each floor of a house", () => {
  assert.deepEqual(readHouse(house()).floors(), [{ base: 1, name: "1" }, { base: 6, name: "2" }]);
});

test("a solid block and an open platform have no floors", () => {
  const solid = house();
  solid.blocks.fill(1);
  assert.deepEqual(readHouse(solid).floors(), []);
  const open = house();
  open.blocks.fill(0);
  open.blocks.fill(1, 0, 13 * 11);
  assert.deepEqual(readHouse(open).floors(), []);
});

test("tells rooms from walls and furniture, and lifts off the ceiling", () => {
  const reader = readHouse(house());
  const plan = reader.plan(reader.floors(), 0);
  assert.deepEqual(plan.rooms, [{ cells: 35, x: 3, z: 3, width: 7, length: 5 }]);
  assert.equal(plan.top, 5);
  assert.equal(plan.room[at(4, 3)], 1);
  assert.equal(plan.wall[at(2, 3)], 1);
  assert.equal(plan.outside[at(0, 0)], 1);
});

test("a doorway parts two rooms", () => {
  const reader = readHouse(house());
  const { rooms } = reader.plan(reader.floors(), 1);
  assert.deepEqual(rooms.map(({ width, length }) => [width, length]), [[3, 5], [3, 5]]);
});

test("joins windows into one frame and tells them from doors", () => {
  const reader = readHouse(house());
  const { openings } = reader.plan(reader.floors(), 0);
  assert.deepEqual(openings.find(({ kind }) => kind === "window"), { kind: "window", along: "z", across: 10, out: 1, from: 4, to: 5, low: 2, high: 3 });
  assert.deepEqual(openings.find(({ kind }) => kind === "door"), { kind: "door", along: "z", across: 2, out: -1, from: 5, to: 5, low: 1, high: 2 });
  assert.equal(openings.length, 2);
});

test("a wall hides only the room it stands along", () => {
  const reader = readHouse(house());
  const { hides } = reader.plan(reader.floors(), 0);
  // SIDES: +x, -x, +z, -z.
  assert.equal(hides[at(10, 5)], 1);
  assert.equal(hides[at(2, 5)], 2);
  assert.equal(hides[at(5, 8)], 4);
  assert.equal(hides[at(5, 2)], 8);
  // The corner post goes only when both walls beside it do.
  assert.equal(hides[at(10, 8)], 16);
});

test("measures the clear floor, round furniture and by height", () => {
  const raised = house();
  // The far three rows of the room are a step higher, and a barrel stands in the near part.
  for (let z = 3; z <= 7; z++) for (let x = 7; x <= 9; x++) raised.blocks[(1 * 11 + z) * 13 + x] = 1;
  const reader = readHouse(raised);
  const { level, spaces, stump } = reader.plan(reader.floors(), 0);
  assert.equal(level[at(5, 5)], 1);
  assert.equal(level[at(8, 5)], 2);
  assert.equal(level[at(4, 3)], 0);
  assert.deepEqual(spaces.slice(0, 2), [{ x: 3, z: 4, width: 4, length: 4 }, { x: 7, z: 3, width: 3, length: 5 }]);
  // The wall beside the raised part keeps one more block.
  assert.equal(stump[at(10, 5)], 2);
  assert.equal(stump[at(2, 5)], 1);
});

test("cuts all of the open floor into spaces, and finds the roomiest at a spot", () => {
  const reader = readHouse(house());
  const { level, spaces } = reader.plan(reader.floors(), 0);
  // The barrel in the corner leaves a strip beside it and a block behind.
  const covered = new Set(spaces.flatMap(({ x, z, width, length }) => Array.from({ length: width * length }, (_, i) => at(x + (i % width), z + Math.floor(i / width)))));
  assert.equal(covered.size, 34);
  assert.equal(spaces.reduce((sum, { width, length }) => sum + width * length, 0), 34);
  assert.deepEqual(spaceAt(level, 13, 3, 3), { x: 3, z: 3, width: 1, length: 5 });
  assert.deepEqual(spaceAt(level, 13, 9, 3), { x: 5, z: 3, width: 5, length: 5 });
  assert.equal(spaceAt(level, 13, 4, 3), null);
  assert.equal(spaceAt(level, 13, -1, 3), null);
});

test("eaves over open ground go with the roof", () => {
  const eaves = house();
  for (let z = 2; z <= 8; z++) eaves.blocks[(4 * 11 + z) * 13 + 11] = 1;
  // Also over rocks on the ground.
  eaves.blocks[(0 * 11 + 5) * 13 + 11] = 1;
  const reader = readHouse(eaves);
  assert.equal(reader.plan(reader.floors(), 0).eaves[at(11, 5)], 4);
});

test("floors move and split without running into each other", () => {
  const floors: Floor[] = [{ base: 1, name: "1" }, { base: 6, name: "2" }];
  assert.deepEqual(moveFloor(floors, 1, -1, 12), [{ base: 1, name: "1" }, { base: 5, name: "2" }]);
  assert.equal(moveFloor(floors, 0, -1, 12), null);
  assert.equal(moveFloor([{ base: 4, name: "1" }, floors[1]], 0, 1, 12), null);
  assert.deepEqual(addFloor(floors, 1, 12), [...floors, { base: 9, name: "3" }]);
  assert.equal(addFloor([{ base: 1, name: "1" }, { base: 3, name: "2" }], 0, 12), null);
});
