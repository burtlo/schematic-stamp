import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SchematicVolume } from "../schem/parseSchem";
import { chooseSwaps, searchSolids, solidBlocks, swapCells, swapMaterials, swappedRows, swapSources, swapVolume, swapWarning, withRecent } from "./solidSwap";

const list = solidBlocks([
  ["minecraft:smooth_stone", "Smooth Stone", 1],
  ["minecraft:stone", "Stone", 1],
  ["minecraft:cyan_concrete", "Cyan Concrete", 1],
  ["minecraft:light_gray_concrete", "Light Gray Concrete", 1],
  ["minecraft:white_wool", "White Wool", 1],
  ["minecraft:oak_log[axis=y]", "Oak Log", 1],
  ["minecraft:birch_log[axis=y]", "Birch Log", 1],
  ["minecraft:gold_block", "Block of Gold", 0],
  ["minecraft:obsidian", "Obsidian", 0],
]);
const solids = new Map(list.map((block) => [block.id, block]));
const plain = (id: string) => solids.get(id)?.plain === true;

/** A row of blocks along x. */
function row(...states: string[]): SchematicVolume {
  const palette = [...new Set(states)];
  return { width: states.length, height: 1, length: 1, palette, blocks: Uint16Array.from(states, (state) => palette.indexOf(state)) };
}
const states = (volume: SchematicVolume) => [...volume.blocks].map((index) => volume.palette[index]);

const S = "minecraft:smooth_stone";
const redstone = { category: "redstone" };

describe("swapping solid blocks", () => {
  it("finds solid blocks most used first, counts those on redstone, and leaves ones touching a piston", () => {
    const volume = row(S, "minecraft:redstone_wire[power=0]", S, S, "minecraft:air", "minecraft:stone", "minecraft:air", S, "minecraft:piston[extended=false,facing=up]");
    assert.deepEqual(swapSources(volume, plain), [
      { id: S, cells: [0, 2, 3], power: 2 },
      { id: "minecraft:stone", cells: [5], power: 0 },
    ]);
  });

  it("draws a copy, keeps the original, and keeps a log lying down", () => {
    const volume = row(S, "minecraft:oak_log[axis=x]", "minecraft:lever");
    const sources = swapSources(volume, plain);
    const swaps = swapCells(volume, sources, { [S]: "minecraft:cyan_concrete", "minecraft:oak_log": "minecraft:birch_log" }, solids);
    assert.deepEqual(states(swapVolume(volume, swaps)), ["minecraft:cyan_concrete", "minecraft:birch_log[axis=x]", "minecraft:lever"]);
    assert.deepEqual(states(volume), [S, "minecraft:oak_log[axis=x]", "minecraft:lever"]);
    assert.equal(swapVolume(volume, swapCells(volume, sources, { [S]: S }, solids)), volume);
  });

  it("moves shopping-list counts by role, keeps blocks left as built, and joins rows of the same block", () => {
    const rows = [
      { id: S, name: "Smooth Stone", count: 1 },
      { id: S, name: "Smooth Stone", count: 4, role: "power" },
      { id: "minecraft:cyan_concrete", name: "Cyan Concrete", count: 2, role: "power" },
      { id: S, name: "Smooth Stone", count: 3, role: "any" },
    ];
    const swapped = swappedRows([{ id: S, cells: [0, 1, 2, 3, 4, 5, 6], power: 4 }], { [S]: "minecraft:cyan_concrete" }, solids);
    assert.deepEqual(swapMaterials(rows, swapped).map((r) => [r.id.slice(10), r.count, r.role]), [
      ["smooth_stone", 1, undefined],
      ["cyan_concrete", 6, "power"],
      ["cyan_concrete", 3, "any"],
    ]);
    assert.deepEqual(swapMaterials([{ id: S, name: "Smooth Stone", count: 9 }], swapped).map((r) => [r.id.slice(10), r.count]), [
      ["cyan_concrete", 7],
      ["smooth_stone", 2],
    ]);
  });

  it("finds blocks by parts of any words, best match first", () => {
    const names = (query: string) => searchSolids(list, query).map((block) => block.name);
    assert.deepEqual(names("cy con"), ["Cyan Concrete"]);
    assert.deepEqual(names("concrete"), ["Cyan Concrete", "Light Gray Concrete"]);
    assert.deepEqual(names("stone"), ["Stone", "Smooth Stone"]);
    assert.deepEqual(names("gold block"), ["Block of Gold"]);
    assert.deepEqual(names("glass"), []);
    assert.equal(names("").length, list.length);
  });

  it("uses the preferred block for any redstone stamp's main solid block, but not elsewhere or in a saved copy", () => {
    const volume = row("minecraft:stone", "minecraft:stone", S);
    const sources = swapSources(volume, plain);
    const cyan = "minecraft:cyan_concrete";
    assert.deepEqual(chooseSwaps(volume, sources, {}, cyan, redstone), { "minecraft:stone": cyan });
    assert.deepEqual(chooseSwaps(volume, sources, { [S]: "minecraft:gold_block" }, cyan, redstone), { "minecraft:stone": cyan, [S]: "minecraft:gold_block" });
    assert.deepEqual(chooseSwaps(volume, sources, {}, cyan, { category: "medieval_houses" }), {});
    assert.deepEqual(chooseSwaps(volume, sources, {}, cyan, { category: "redstone", madeFrom: "x" }), {});
    assert.deepEqual(chooseSwaps(volume, [], {}, cyan, redstone), {});
  });

  it("does not carry over a block that could break the build, and says why", () => {
    const wool = "minecraft:white_wool";
    const sculk = row(S, "minecraft:sculk_sensor[power=0]", wool);
    const sources = swapSources(sculk, plain);
    assert.deepEqual(sources.map((s) => s.id), [S], "wool there is part of the circuit");
    assert.match(swapWarning(sculk, wool), /sculk/);
    assert.deepEqual(chooseSwaps(sculk, sources, {}, wool, redstone), {});
    assert.match(swapWarning(row(S, "minecraft:piston[facing=up]"), "minecraft:obsidian"), /Pistons/);
    assert.equal(swapWarning(row(S), "minecraft:obsidian"), "");
  });

  it("keeps the last ten blocks used, newest first, once each", () => {
    let preference = { block: null as string | null, recent: [] as string[] };
    for (const id of ["a", "b", "a", ..."cdefghijkl"]) preference = withRecent(preference, id);
    assert.equal(preference.recent.length, 10);
    assert.equal(preference.recent[0], "l");
    assert.equal(withRecent({ block: null, recent: ["a", "b"] }, "b").recent.join(""), "ba");
  });
});
