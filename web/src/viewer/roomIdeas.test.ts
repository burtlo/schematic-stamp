import assert from "node:assert/strict";
import { test } from "node:test";
import type { SchematicVolume } from "../schem/parseSchem";
import { readHouse } from "./floors";
import { fitter, furnish, furnishedPlan, turnPiece, type Piece, type Placed } from "./furniture";
import { roomRules, usesOf } from "./placement";
import { furnishRoom, ideasFor, type Offer } from "./roomIdeas";
import { measureRooms } from "./rooms";

const isFull = (state: string) => /stone|planks/.test(state);

/** One room this wide and long and four high, with a door in the middle of its west wall. */
function empty(wide: number, long: number) {
  const [width, height, length] = [wide + 4, 6, long + 4];
  const palette = ["minecraft:air", "minecraft:stone", "minecraft:oak_door[facing=east,half=lower]", "minecraft:oak_door[facing=east,half=upper]"];
  const blocks = new Uint16Array(width * height * length);
  for (let y = 0; y < height; y++) for (let z = 1; z < length - 1; z++) for (let x = 1; x < width - 1; x++) {
    const wall = x === 1 || z === 1 || x === width - 2 || z === length - 2;
    const door = x === 1 && z === length >> 1 && (y === 1 || y === 2);
    if (door) blocks[(y * length + z) * width + x] = y + 1;
    else if (wall || y === 0 || y === height - 1) blocks[(y * length + z) * width + x] = 1;
  }
  const volume: SchematicVolume = { width, height, length, blocks, palette };
  const reader = readHouse(volume);
  const plan = reader.plan(reader.floors(), 0);
  return { volume, plan, room: measureRooms(plan, volume, isFull)[0], isFull, others: [] as { at: Placed; piece: Piece }[] };
}

function offer(id: string, tags: string[], ...names: [x: number, y: number, z: number, name: string][]): Offer {
  const blocks = names.map(([x, y, z, name], from) => ({ x, y, z, state: `minecraft:${name}`, from }));
  const size = (axis: 0 | 1 | 2) => Math.max(...names.map((each) => each[axis])) + 1;
  const [width, height, length] = [size(0), size(1), size(2)];
  return { id, tags, piece: { width, height, length, blocks, stands: [], origin: [0, 0, 0], stampSize: [width, length], backed: height > 1, fixed: false, hangs: false, uses: usesOf({ width, length, blocks }, isFull) } };
}
const bed = offer("bed", ["bed", "bedroom"], [0, 0, 0, "red_bed[facing=north,part=head]"], [0, 0, 1, "red_bed[facing=north,part=foot]"]);
const closet = offer("closet", ["wardrobe"], ...[0, 1, 2].flatMap((y): [number, number, number, string][] => [[0, y, 0, "oak_planks"], [1, y, 0, "oak_planks"]]));
const lamp = offer("lamp", ["lamp"], [0, 0, 0, "shroomlight"]);
const all = [bed, closet, lamp];
/** The same numbers every time. */
const dice = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

test("knows which rooms there is furniture for", () => {
  assert.deepEqual(ideasFor(all), ["bedroom"]);
  assert.deepEqual(ideasFor([closet, lamp]), []);
});

test("furnishes a bedroom that one can live in, whatever the dice say", () => {
  const room = empty(7, 7);
  for (let seed = 1; seed <= 25; seed++) {
    const put = furnishRoom("bedroom", room, all, dice(seed))!;
    assert.deepEqual(put.map(({ stamp }) => stamp), ["bed", "closet", "lamp", "lamp"]);
    assert.ok(put.every(({ idea }) => idea === "bedroom"));
    const standing = put.map((at) => ({ at, piece: turnPiece(all.find(({ id }) => id === at.stamp)!.piece, at.turn) }));
    for (const one of standing) {
      const others = standing.filter((each) => each !== one);
      const without = { ...room, volume: furnish(room.volume, others), plan: furnishedPlan(room.plan, others, room.volume.width) };
      const { problem, warning } = fitter(without)(one.piece, one.at.x, one.at.z);
      assert.equal(problem + warning + roomRules(without, others)(one.piece, one.at.x, one.at.y, one.at.z), "", `seed ${seed}, ${one.at.stamp}`);
    }
    // The closet has its back to a wall.
    const { at, piece } = standing[1];
    const far = [at.z, room.volume.width - at.x - piece.width, room.volume.length - at.z - piece.length, at.x][at.turn];
    assert.equal(far, 2, `seed ${seed}`);
  }
});

test("is another room with other dice", () => {
  const room = empty(7, 7);
  const ways = new Set([1, 2, 3, 4, 5, 6].map((seed) => JSON.stringify(furnishRoom("bedroom", room, all, dice(seed)))));
  assert.ok(ways.size > 1);
});

test("leaves what is there, and does not bring a second one", () => {
  const room = empty(7, 7);
  const mine = { at: { stamp: "bed", x: 5, y: 1, z: 5, turn: 0 }, piece: bed.piece };
  const put = furnishRoom("bedroom", { ...room, others: [mine] }, all, dice(3))!;
  assert.deepEqual(put.map(({ stamp }) => stamp), ["closet", "lamp", "lamp"]);
});

test("is no bedroom without room for a bed", () => {
  const wide = offer("bed", ["bed"], ...Array.from({ length: 6 }, (_, x): [number, number, number, string] => [x, 0, 0, "red_bed[part=foot]"]));
  assert.equal(furnishRoom("bedroom", empty(4, 4), [wide, lamp], dice(1)), null);
  assert.equal(furnishRoom("ballroom", empty(4, 4), all, dice(1)), null);
});

test("a room that came with a bed gets none", () => {
  const room = empty(7, 7);
  const { width, length, blocks, palette } = room.volume;
  palette.push("minecraft:blue_bed[facing=north,part=head]");
  blocks[(length + 2) * width + 4] = palette.length - 1;
  assert.deepEqual(furnishRoom("bedroom", room, all, dice(5))!.map(({ stamp }) => stamp), ["closet", "lamp", "lamp"]);
});
