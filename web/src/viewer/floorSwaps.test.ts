import assert from "node:assert/strict";
import { test } from "node:test";
import { swapCatalog, swapMaterials, swapSources, swapVolume } from "./blockSwap";
import type { FloorPlan } from "./floors";
import { choicesOn, floorCells, followHouse, partCells, partRows, sourcesOn, swapOn, swapParts, textureOn, withoutEmpty, type FloorEdit } from "./floorSwaps";
import { newTexture, type TextureChoice } from "./texture";

const mc = (id: string) => `minecraft:${id}`;
const catalog = swapCatalog({
  solids: [],
  blocks: [["stone", "solid"], ["oak_planks", "solid"], ["birch_planks", "solid"], ["bricks", "solid"], ["oak_door", "door"], ["birch_door", "door"]].map(([id, family]): [string, string, string, string] => [mc(id), mc(id), id, family]),
  walls: {},
  families: { solid: { props: {}, usual: {} }, door: { props: { half: ["lower", "upper"] }, usual: { half: "lower" } } },
  looks: ["solid"],
});

/** A tower one block wide: this state in each layer, from the ground up. */
const tower = (...states: string[]) => {
  const palette = [...new Set(states)];
  return { width: 1, height: states.length, length: 1, palette, blocks: Uint16Array.from(states, (state) => palette.indexOf(state)) };
};
const [O, B, R] = [mc("oak_planks"), mc("birch_planks"), mc("bricks")];
const house = tower(O, O, O, O, O, O);
const sources = swapSources(house, () => false);
/** The floor of these layers. */
const floor = (name: string, layers: number[], height = house.height): FloorEdit => ({ key: name, name, cells: Uint8Array.from({ length: height }, (_, y) => (layers.includes(y) ? 1 : 0)), swaps: {}, textures: {} });
const shown = (volume: typeof house, from: typeof sources, swaps: Record<string, { to: string }>, textures: TextureChoice, edits: FloorEdit[]) => {
  const built = swapVolume(volume, partCells(volume, swapParts(volume, from, swaps, textures, edits), catalog), catalog);
  return [...built.blocks].map((kind) => built.palette[kind].replace("minecraft:", "").split("_")[0]);
};

test("a floor reaches from its boards up to what is lifted off", () => {
  // Three columns: a room under a ceiling at 4, a wall, and eaves from 3 up.
  const plan = { base: 2, top: 5, room: Uint8Array.of(1, 0, 0), ceiling: Uint16Array.of(4, 0, 0), eaves: Uint16Array.of(0, 0, 3) } as unknown as FloorPlan;
  const cells = floorCells(plan, 7);
  const layers = (column: number) => [0, 1, 2, 3, 4, 5, 6].filter((y) => cells[y * 3 + column]);
  assert.deepEqual([layers(0), layers(1), layers(2)], [[1, 2, 3], [1, 2, 3, 4], [1, 2]]);
});

test("one floor's swap leaves the rest alone, and goes before the house's", () => {
  const upper = swapOn(floor("2", [3, 4]), {}, O, B, false);
  assert.deepEqual(shown(house, sources, {}, {}, [upper]), ["oak", "oak", "oak", "birch", "birch", "oak"]);
  assert.deepEqual(shown(house, sources, { [O]: { to: R } }, {}, [upper]), ["bricks", "bricks", "bricks", "birch", "birch", "bricks"]);
});

test("a floor can keep a block the house has swapped", () => {
  const kept = swapOn(floor("1", [0, 1]), { [O]: { to: R } }, O, O, false);
  assert.deepEqual(shown(house, sources, { [O]: { to: R } }, {}, [kept]), ["oak", "oak", "bricks", "bricks", "bricks", "bricks"]);
  // Where the house has it as built there is nothing to keep.
  assert.deepEqual(withoutEmpty([swapOn(swapOn(floor("1", [0]), {}, O, B, false), {}, O, O, false)]), []);
});

test("a choice for the whole house is for every floor", () => {
  const edits = [swapOn(floor("1", [0, 1]), {}, O, B, false)];
  assert.deepEqual(shown(house, sources, { [O]: { to: R } }, {}, followHouse(edits, O, "swaps")), Array(6).fill("bricks"));
  assert.equal(followHouse(edits, B, "swaps").length, 1);
});

test("textures are mixed in on one floor, or left out on it", () => {
  const all = { ...newTexture(), base: 0, mix: [{ id: R, weight: 1 }] };
  assert.deepEqual(shown(house, sources, {}, {}, [textureOn(floor("1", [1, 2]), {}, O, all)]), ["oak", "bricks", "bricks", "oak", "oak", "oak"]);
  const plain = textureOn(floor("1", [1, 2]), { [O]: all }, O, null);
  assert.deepEqual(shown(house, sources, {}, { [O]: all }, [plain]), ["bricks", "oak", "oak", "bricks", "bricks", "bricks"]);
  assert.deepEqual(choicesOn({}, { [O]: all }, plain).textures, {});
});

test("where floors overlap, the one changed last shows", () => {
  const [one, two] = [swapOn(floor("1", [0, 1, 2]), {}, O, B, false), swapOn(floor("2", [2, 3]), {}, O, R, false)];
  assert.deepEqual(shown(house, sources, {}, {}, [one, two]), ["birch", "birch", "bricks", "bricks", "oak", "oak"]);
  assert.deepEqual(shown(house, sources, {}, {}, [two, one]), ["birch", "birch", "birch", "bricks", "oak", "oak"]);
});

test("a door on the edge of a floor stays whole", () => {
  const doors = tower(O, `${mc("oak_door")}[half=lower]`, `${mc("oak_door")}[half=upper]`);
  const kinds = swapSources(doors, () => false);
  const swapped = (layers: number[]) => shown(doors, kinds, {}, {}, [swapOn(floor("1", layers, 3), {}, mc("oak_door"), mc("birch_door"), false)]);
  assert.deepEqual(swapped([0, 1]), ["oak", "birch", "birch"]);
  assert.deepEqual(swapped([2]), ["oak", "oak", "oak"]);
});

test("lists count one floor, and the whole house with a floor swapped", () => {
  assert.deepEqual(sourcesOn(house, sources, floor("1", [0, 1]).cells).map(({ id, cells }) => [id, cells.length]), [[O, 2]]);
  const rows = partRows(house, swapParts(house, sources, {}, {}, [swapOn(floor("1", [0, 1]), {}, O, B, false)]), catalog);
  assert.deepEqual(swapMaterials([{ id: O, name: "Oak", count: 6 }], rows).map(({ id, count }) => [id, count]), [[B, 2], [O, 4]]);
});
