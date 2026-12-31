import assert from "node:assert/strict";
import { test } from "node:test";
import type { SchematicVolume } from "../schem/parseSchem";
import { readHouse } from "./floors";
import { bestSpot, coveredItems, fitsSomewhere, fitter, furnish, furnishedPlan, liftPiece, pieceItems, readFurniture, turnPiece, writeFurniture, type Placed } from "./furniture";
import { measureRooms } from "./rooms";

const isPlain = (state: string) => /planks|stone$|terracotta/.test(state);

/** A volume from its layers, bottom first, each with its rows from north to south. */
function build(layers: string[][], key: Record<string, string>): SchematicVolume {
  const marks = [".", ...Object.keys(key)];
  const [height, length, width] = [layers.length, layers[0].length, layers[0][0].length];
  const blocks = Uint16Array.from(layers.flat().join(""), (mark) => marks.indexOf(mark));
  return { width, height, length, blocks, palette: ["minecraft:air", ...Object.values(key).map((name) => `minecraft:${name}`)] };
}

/** A sideboard two wide with a pot on it, on a floor and against a wall. */
const sideboard = () =>
  build(
    [
      ["PPPP", "PPPP", "PPPP"],
      ["WWWW", ".BB.", "...."],
      ["WWWW", ".F..", "...."],
      ["WWWW", "....", "...."],
    ],
    { P: "oak_planks", W: "white_terracotta", B: "barrel[facing=south]", F: "flower_pot" },
  );

/** One room, 5 by 5 and four high, with a door in its west wall and a carpet in the far corner. */
function house() {
  const solid = Array(9).fill("#########");
  const ring = (inside: (z: number) => string) => Array.from({ length: 9 }, (_, z) => (z < 1 || z > 7 ? "........." : z === 1 || z === 7 ? ".#######." : inside(z)));
  return build(
    [
      solid,
      ring((z) => (z === 4 ? ".D.....#." : z === 6 ? ".#....C#." : ".#.....#.")),
      ring((z) => (z === 4 ? ".U.....#." : ".#.....#.")),
      ring(() => ".#.....#."),
      ring(() => ".#.....#."),
      ring(() => ".#######."),
    ],
    { "#": "stone", D: "oak_door[facing=east,half=lower]", U: "oak_door[facing=east,half=upper]", C: "red_carpet" },
  );
}

function setting() {
  const volume = house();
  const reader = readHouse(volume);
  const plan = reader.plan(reader.floors(), 0);
  const [room] = measureRooms(plan, volume, isPlain);
  return { volume, plan, room, isFull: isPlain };
}

test("lifts a piece off its floor and wall", () => {
  const piece = liftPiece(sideboard(), isPlain)!;
  assert.deepEqual([piece.width, piece.height, piece.length], [2, 2, 1]);
  assert.deepEqual(piece.blocks.map(({ x, y, z, state }) => [x, y, z, state]), [
    [0, 0, 0, "minecraft:barrel[facing=south]"],
    [1, 0, 0, "minecraft:barrel[facing=south]"],
    [0, 1, 0, "minecraft:flower_pot"],
  ]);
  assert.equal(piece.backed, true);
  assert.deepEqual(piece.origin, [-1, -1, -1]);
});

test("leaves out pieces with works in them", () => {
  const works = sideboard();
  works.palette[4] = "minecraft:sticky_piston[facing=up]";
  assert.equal(liftPiece(works, isPlain), null);
});

test("turns a piece with its blocks", () => {
  const piece = turnPiece(liftPiece(sideboard(), isPlain)!, 1);
  assert.deepEqual([piece.width, piece.length], [1, 2]);
  assert.deepEqual(piece.blocks[0], { ...piece.blocks[0], x: 0, z: 0, state: "minecraft:barrel[facing=west]" });
  assert.deepEqual([piece.blocks[1].x, piece.blocks[1].z], [0, 1]);
});

test("says why a piece does not fit, or what is awkward about it", () => {
  const all = setting();
  const fit = fitter(all);
  const piece = liftPiece(sideboard(), isPlain)!;
  assert.deepEqual(fit(piece, 4, 2), { y: 1, problem: "", warning: "" });
  assert.match(fit(piece, 6, 2).problem, /between the walls/);
  assert.match(fit(piece, 8, 2).problem, /Outside/);
  assert.match(fit(piece, 2, 4).warning, /door/);
  // A carpet makes way.
  assert.equal(fit(piece, 5, 6).problem, "");
  const tall = { ...piece, height: 5, blocks: [...piece.blocks, { ...piece.blocks[0], y: 4 }] };
  assert.match(fit(tall, 4, 2).problem, /Too tall/);
  assert.equal(fitsSomewhere(fit, tall, all.room.cells, all.volume.width), false);
  assert.equal(fitsSomewhere(fit, piece, all.room.cells, all.volume.width), true);
});

test("a second piece keeps off the first, and the open floor shrinks", () => {
  const all = setting();
  const { width } = all.volume;
  const piece = liftPiece(sideboard(), isPlain)!;
  const put = [{ at: { stamp: "a", x: 4, y: 1, z: 2, turn: 0 }, piece }];
  const volume = furnish(all.volume, put);
  const plan = furnishedPlan(all.plan, put, width);
  assert.match(fitter({ ...all, volume, plan })(piece, 5, 2).problem, /in the way/);
  const open = (level: ArrayLike<number>) => all.room.cells.filter((cell) => level[cell]).length;
  assert.equal(open(all.plan.level) - open(plan.level), 2);
  assert.equal(all.volume.palette.length, house().palette.length, "the house itself stays as it was");
  assert.equal(furnish(all.volume, []), all.volume);
});

test("puts a back against the wall that is near", () => {
  const all = setting();
  const { width, length } = all.volume;
  const room = new Uint8Array(width * length);
  for (const cell of all.room.cells) room[cell] = 1;
  const piece = liftPiece(sideboard(), isPlain)!;
  const spot = (x: number, z: number) => bestSpot(fitter(all), piece, z * width + x, [0, 1, 2, 3], 0, room, width);
  assert.deepEqual([spot(4, 2).turn, spot(4, 2).z], [0, 2]);
  assert.deepEqual([spot(6, 4).turn, spot(6, 4).x], [1, 6]);
  assert.deepEqual([spot(4, 6).turn, spot(4, 6).z], [2, 6]);
});

test("counts the items of a piece", () => {
  assert.deepEqual([...pieceItems([liftPiece(sideboard(), isPlain)!])], [["minecraft:barrel", 2], ["minecraft:flower_pot", 1]]);
});

test("counts the carpets furniture took the place of", () => {
  const { volume } = setting();
  const piece = liftPiece(sideboard(), isPlain)!;
  const put = (x: number, z: number) => [...coveredItems(volume, [{ at: { stamp: "a", x, y: 1, z, turn: 0 }, piece }])];
  assert.deepEqual(put(5, 6), [["minecraft:red_carpet", 1]]);
  assert.deepEqual(put(4, 2), []);
});

test("keeps furniture in the browser, and copes with nonsense there", () => {
  let kept = "";
  const placed: Placed = { stamp: "a", x: 1, y: 2, z: 3, turn: 1 };
  writeFurniture(new Map([["house", [placed]], ["empty", []]]), { setItem: (_, value) => void (kept = value) });
  assert.deepEqual([...readFurniture({ getItem: () => kept })], [["house", [placed]]]);
  assert.equal(readFurniture({ getItem: () => "{" }).size, 0);
  assert.deepEqual(readFurniture({ getItem: () => '{"house":[{"stamp":"a"}]}' }).get("house"), []);
});
