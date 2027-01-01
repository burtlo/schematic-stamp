import assert from "node:assert/strict";
import { test } from "node:test";
import type { SchematicVolume } from "../schem/parseSchem";
import { readHouse } from "./floors";
import { furnish, furnishedPlan, type Piece, type Placed } from "./furniture";
import { roomRules, usesOf } from "./placement";
import { measureRooms } from "./rooms";

const isFull = (state: string) => /stone|planks|wool/.test(state);

/** One room, 5 by 7 and four high, with a door in its west wall and one in its east wall; `inside` are its rows at the floor. */
function room(inside: string[] = Array(7).fill(".....")) {
  const key: Record<string, string> = { "#": "stone", W: "oak_door[facing=east,half=lower]", w: "oak_door[facing=east,half=upper]", C: "chest[facing=west]" };
  const marks = [".", ...Object.keys(key)];
  const layers = Array.from({ length: 6 }, (_, y) =>
    Array.from({ length: 11 }, (_, z) => {
      if (y === 0) return "#########";
      if (z < 1 || z > 9) return ".........";
      if (z === 1 || z === 9 || y === 5) return ".#######.";
      const side = z === 5 && y < 3 ? (y === 1 ? "W" : "w") : "#";
      return `.${side}${y === 1 ? inside[z - 2] : "....."}${side}.`;
    }),
  );
  const blocks = Uint16Array.from(layers.flat().join(""), (mark) => marks.indexOf(mark));
  const volume: SchematicVolume = { width: 9, height: 6, length: 11, blocks, palette: ["minecraft:air", ...Object.values(key).map((name) => `minecraft:${name}`)] };
  const reader = readHouse(volume);
  const plan = reader.plan(reader.floors(), 0);
  return { volume, plan, room: measureRooms(plan, volume, isFull)[0], isFull };
}

/** A piece from its blocks. */
function piece(...blocks: [x: number, y: number, z: number, name: string][]): Piece {
  const all = blocks.map(([x, y, z, name], from) => ({ x, y, z, state: `minecraft:${name}`, from }));
  const size = (axis: 0 | 1 | 2) => Math.max(...blocks.map((block) => block[axis])) + 1;
  const [width, height, length] = [size(0), size(1), size(2)];
  return { width, height, length, blocks: all, stands: [], origin: [0, 0, 0], stampSize: [width, length], backed: false, fixed: false, hangs: false, uses: usesOf({ width, length, blocks: all }, isFull) };
}
const bed = () => piece([0, 0, 0, "red_bed[facing=south,part=foot]"], [0, 0, 1, "red_bed[facing=south,part=head]"]);
const row = (wide: number, name = "oak_planks") => piece(...Array.from({ length: wide }, (_, x): [number, number, number, string] => [x, 0, 0, name]));

/** What is said of a piece in the room at x, z, after others were put in. */
function said(what: Piece, x: number, z: number, others: [Piece, number, number, number?][] = [], all = room()): string {
  const put = others.map(([each, ox, oz, oy = 1]) => ({ at: { stamp: "a", x: ox, y: oy, z: oz, turn: 0 } as Placed, piece: each }));
  const { width } = all.volume;
  return roomRules({ ...all, volume: furnish(all.volume, put), plan: furnishedPlan(all.plan, put, width) }, put)(what, x, 1, z);
}

test("is fine with a bed in a corner", () => {
  assert.equal(said(bed(), 2, 2), "");
});

test("a bed needs two blocks of air over it, whichever comes first", () => {
  const shelf = row(1);
  assert.match(said(bed(), 2, 2, [[shelf, 2, 2, 3]]), /stand up over the bed/);
  assert.equal(said(bed(), 2, 2, [[shelf, 2, 2, 4]]), "");
  const low = piece([0, 0, 0, "barrel"], [0, 1, 0, "oak_planks"], [1, 1, 0, "oak_planks"]);
  assert.match(said(low, 2, 3, [[bed(), 3, 2]]), /stand up over the bed/);
});

test("a chest needs air to open and a place to stand", () => {
  const chest = row(1, "chest[facing=south]");
  assert.equal(said(chest, 2, 2), "");
  assert.match(said(chest, 2, 2, [[row(1), 2, 2, 2]]), /cannot open/);
  // Walled in, in the corner.
  const wall = piece([2, 0, 0, "stone"], [2, 1, 0, "stone"], [2, 0, 1, "stone"], [2, 1, 1, "stone"], [0, 0, 2, "stone"], [0, 1, 2, "stone"], [1, 0, 2, "stone"], [1, 1, 2, "stone"], [2, 0, 2, "stone"], [2, 1, 2, "stone"]);
  assert.match(said(chest, 2, 2, [[wall, 2, 2]]), /no way to reach the chest/);
  assert.match(said(wall, 2, 2, [[chest, 2, 2]]), /no way to reach the chest/);
});

test("the house's own things stay in reach too", () => {
  const all = room(["C....", ".....", ".....", ".....", ".....", ".....", "....."]);
  const wall = piece([1, 0, 0, "stone"], [1, 1, 0, "stone"], [1, 0, 1, "stone"], [1, 1, 1, "stone"], [0, 0, 1, "stone"], [0, 1, 1, "stone"]);
  assert.match(said(wall, 2, 2, [], all), /no way to reach the chest/);
});

test("leaves a way from door to door, and no part of the room closed off", () => {
  const across = piece(...Array.from({ length: 7 }, (_, z): [number, number, number, string] => [0, 0, z, "oak_planks"]));
  assert.match(said(across, 4, 2), /blocks the way/);
  assert.match(said(row(5), 2, 3), /closes off/);
  assert.equal(said(row(4), 2, 3), "");
  // A rug and a lamp under the ceiling are not in the way.
  assert.equal(said(row(5, "red_carpet"), 2, 4), "");
});

test("does not hold against a piece how it is made, or what never worked", () => {
  // The lower bunk has no air over it wherever it stands.
  const bunks = piece([0, 0, 0, "red_bed[facing=south,part=foot]"], [0, 0, 1, "red_bed[facing=south,part=head]"], [0, 1, 0, "blue_bed[facing=south,part=foot]"], [0, 1, 1, "blue_bed[facing=south,part=head]"]);
  assert.deepEqual(bunks.uses, [2, 3]);
  assert.equal(said(bunks, 2, 2), "");
  assert.equal(said(row(1), 6, 8, [[row(1, "chest[facing=south]"), 2, 2], [row(1), 2, 2, 2]]), "");
});
