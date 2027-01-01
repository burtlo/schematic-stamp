import assert from "node:assert/strict";
import { test } from "node:test";
import { readHouse, type FloorPlan } from "./floors";
import { measureRooms, nameRoom, readRoomNames, roomNames, roomOwners, writeRoomNames } from "./rooms";

/** Two rooms, 5 by 5 and 3 by 5, with a doorway between, a door and a window outside, and a bed, a barrel and a lantern. */
function house() {
  const [width, height, length] = [15, 7, 11];
  const palette = ["minecraft:air", "minecraft:stone", "minecraft:oak_door[half=lower]", "minecraft:oak_door[half=upper]", "minecraft:glass_pane", "minecraft:barrel", "minecraft:red_bed[part=foot]", "minecraft:red_bed[part=head]", "minecraft:lantern"];
  const blocks = new Uint16Array(width * height * length);
  const set = (x: number, y: number, z: number, kind: number) => (blocks[(y * length + z) * width + x] = kind);
  for (let y = 0; y <= 5; y++) for (let z = 2; z <= 8; z++) for (let x = 2; x <= 12; x++) if (x === 2 || x === 12 || z === 2 || z === 8 || x === 8 || y % 5 === 0) set(x, y, z, 1);
  set(2, 1, 5, 2);
  set(2, 2, 5, 3);
  for (const y of [1, 2]) set(8, y, 5, 0);
  for (const z of [4, 5]) set(12, 2, z, 4);
  set(3, 1, 3, 6);
  set(4, 1, 3, 7);
  set(11, 1, 7, 5);
  set(5, 4, 5, 8);
  return { width, height, length, blocks, palette };
}
const isFull = (state: string) => /stone|barrel/.test(state);
const measured = () => {
  const volume = house();
  const reader = readHouse(volume);
  const plan = reader.plan(reader.floors(), 0);
  return { plan, volume, rooms: measureRooms(plan, volume, isFull) };
};

test("measures each room and counts its ways in, windows and what is in it", () => {
  const { rooms, volume } = measured();
  const facts = rooms.map(({ cells, holds, doorsteps, ...rest }) => ({ ...rest, places: cells.length, doorsteps: doorsteps.length, holds: Object.fromEntries([...holds].map(([kind, count]) => [volume.palette[kind].replace(/^minecraft:|\[.*/g, ""), count])) }));
  assert.deepEqual(facts, [
    { wide: 5, long: 5, square: true, open: 23, headroom: 4, lowest: 4, ways: 2, windows: 0, places: 25, doorsteps: 2, holds: { red_bed: 1, lantern: 1 } },
    { wide: 3, long: 5, square: true, open: 14, headroom: 4, lowest: 4, ways: 1, windows: 1, places: 15, doorsteps: 1, holds: { barrel: 1 } },
  ]);
});

test("parts a room at narrow openings, not at a post or a passage", () => {
  const rows = (...lines: string[]) => {
    const width = lines[0].length;
    const room = Uint8Array.from(lines.join(""), (mark) => (mark === "#" ? 0 : 1));
    const flat = (value: number) => new Uint16Array(room.length).fill(value);
    const level = Uint16Array.from(lines.join(""), (mark) => (mark === "~" ? 0 : 1));
    const plan = { base: 1, top: 4, room, level, ceiling: flat(4), openings: [] } as unknown as FloorPlan;
    const rooms = measureRooms(plan, { width, height: 5, length: lines.length, palette: ["minecraft:air"], blocks: new Uint16Array(room.length * 5) }, () => true);
    return { sizes: rooms.map(({ cells }) => cells.length), ways: rooms.map(({ ways }) => ways) };
  };
  // Two rooms with a post between them: a way past it on either side.
  assert.deepEqual(rows("###########", "#.........#", "#.........#", "#....#....#", "#.........#", "#.........#", "###########"), { sizes: [24, 20], ways: [2, 2] });
  // A post in the middle of a hall, with more than two blocks to the walls.
  assert.equal(rows("#########", "#.......#", "#.......#", "#.......#", "#...#...#", "#.......#", "#.......#", "#.......#", "#########").sizes.length, 1);
  // A passage and an alcove stay with their room.
  assert.equal(rows("#############", "#....###....#", "#...........#", "#...........#", "#....###....#", "#############").sizes.length, 1);
  assert.deepEqual(rows("########", "#....###", "#......#", "#......#", "#....###", "########").sizes, [20]);
  // No floor, no room.
  assert.deepEqual(rows("#########", "#...#~~~#", "#...#~~~#", "#...#~~~#", "#########").sizes, [9]);
  assert.deepEqual(rows("########", "#......#", "#.~~~~.#", "#.~~~~.#", "#.~~~~.#", "#......#", "########").sizes, [30]);
});

test("says whose place each is", () => {
  const { rooms } = measured();
  const owners = roomOwners(rooms, 15 * 11);
  assert.deepEqual([owners[4 * 15 + 4], owners[4 * 15 + 10], owners[4 * 15 + 8], owners[0]], [0, 1, -1, -1]);
});

test("a name stays with its room, whatever its number", () => {
  const { rooms, plan } = measured();
  const given = nameRoom([], rooms[1], " Pantry ", plan.base, 15);
  assert.deepEqual(roomNames(rooms, given, plan.base, 15), ["Room 1", "Pantry"]);
  assert.deepEqual(roomNames([rooms[1], rooms[0]], given, plan.base, 15), ["Pantry", "Room 2"]);
  assert.deepEqual(roomNames(rooms, given, plan.base + 1, 15), ["Room 1", "Pantry"]);
  assert.deepEqual(roomNames(rooms, given, plan.base + 5, 15), ["Room 1", "Room 2"]);
  assert.deepEqual(roomNames(rooms, nameRoom(given, rooms[1], "Larder", plan.base, 15), plan.base, 15), ["Room 1", "Larder"]);
  assert.deepEqual(nameRoom(given, rooms[1], "", plan.base, 15), []);
});

test("names are kept, and a broken store is an empty one", () => {
  const kept = new Map<string, string>();
  const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
  const names = { cottage: [{ base: 1, x: 2, z: 3, name: "Hall" }] };
  writeRoomNames(names, storage);
  assert.deepEqual(readRoomNames(storage), names);
  assert.deepEqual(readRoomNames({ getItem: () => "[oops" }), {});
});
