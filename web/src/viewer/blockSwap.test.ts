import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SchematicVolume } from "../schem/parseSchem";
import { changesCircuit, chooseSwaps, itemsFor, searchBlocks, swapCatalog, swapCells, swapMaterials, swappedRows, swapSources, swapVolume, swapWarning, swapWarnings, withRecent, type SwapChoice } from "./blockSwap";

const sides = (...values: string[]) => ({ north: values, east: values, south: values, west: values });
const all = (value: string) => ({ north: value, east: value, south: value, west: value });
const facing = ["north", "east", "south", "west"];
const catalog = swapCatalog({
  solids: [
    ["minecraft:smooth_stone", "Smooth Stone", 1],
    ["minecraft:stone", "Stone", 1],
    ["minecraft:cyan_concrete", "Cyan Concrete", 1],
    ["minecraft:light_gray_concrete", "Light Gray Concrete", 1],
    ["minecraft:white_wool", "White Wool", 1],
    ["minecraft:oak_log[axis=y]", "Oak Log", 1],
    ["minecraft:birch_log[axis=y]", "Birch Log", 1],
    ["minecraft:gold_block", "Block of Gold", 0],
    ["minecraft:obsidian", "Obsidian", 0],
  ],
  blocks: [
    ...["smooth_stone|Smooth Stone", "stone|Stone", "cyan_concrete|Cyan Concrete", "light_gray_concrete|Light Gray Concrete", "white_wool|White Wool", "gold_block|Block of Gold", "obsidian|Obsidian"].map((row) => [...row.split("|"), "solid"]),
    ...["oak_log|Oak Log", "birch_log|Birch Log"].map((row) => [...row.split("|"), "solid#2"]),
    ...["oak_stairs|Oak Stairs|stairs", "brick_stairs|Brick Stairs|stairs", "oak_slab|Oak Slab|slab", "oak_fence|Oak Fence|fence", "birch_fence|Birch Fence|fence", "stone_wall|Stone Wall|wall",
      "oak_door|Oak Door|door", "birch_door|Birch Door|door", "torch|Torch|torch", "soul_torch|Soul Torch|torch", "chest|Chest|chest", "copper_chest|Copper Chest|chest", "barrel|Barrel|barrel", "hopper|Hopper|hopper", "sand|Sand|concrete_powder", "piston|Piston|piston"].map((row) => row.split("|")),
  ].map(([id, name, family]): [string, string, string, string] => [`minecraft:${id}`, `minecraft:${id}`, name, family]),
  walls: { "minecraft:torch": ["minecraft:wall_torch", "wall_torch"], "minecraft:soul_torch": ["minecraft:soul_wall_torch", "wall_torch"] },
  families: {
    solid: { props: {}, usual: {} },
    "solid#2": { props: { axis: ["x", "y", "z"] }, usual: { axis: "y" } },
    stairs: { props: { facing, half: ["bottom", "top"], shape: ["straight", "inner_left"] }, usual: { facing: "north", half: "bottom", shape: "straight" } },
    slab: { props: { type: ["bottom", "double", "top"] }, usual: { type: "bottom" } },
    fence: { props: sides("false", "true"), usual: all("false") },
    wall: { props: { ...sides("none", "low", "tall"), up: ["false", "true"] }, usual: { ...all("none"), up: "true" } },
    door: { props: { half: ["lower", "upper"] }, usual: { half: "lower" } },
    torch: { props: {}, usual: {} },
    wall_torch: { props: { facing }, usual: { facing: "north" } },
    chest: { props: { facing, type: ["single", "left", "right"] }, usual: { facing: "north", type: "single" } },
    barrel: { props: { facing: ["up", ...facing] }, usual: { facing: "north" } },
    hopper: { props: { facing: ["down", ...facing] }, usual: { facing: "down" } },
    concrete_powder: { props: {}, usual: {} },
    piston: { props: { extended: ["false", "true"], facing: ["up", ...facing] }, usual: { extended: "false", facing: "north" } },
  },
  looks: ["solid", "stairs", "slab", "fence", "torch", "wall_torch"],
});
const list = [...catalog.blocks.values()].filter((block) => block.solid);
const plain = (id: string) => catalog.blocks.get(id)?.plain === true;
const mc = (id: string) => `minecraft:${id}`;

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
    assert.deepEqual(swapSources(volume, plain).filter((s) => s.solid).map(({ id, cells, held, power }) => ({ id, cells, held, power })), [
      { id: S, cells: [0, 2, 3], held: [7], power: 2 },
      { id: "minecraft:stone", cells: [5], held: [], power: 0 },
    ]);
  });

  it("draws a copy, keeps the original, and keeps a log lying down", () => {
    const volume = row(S, "minecraft:oak_log[axis=x]", "minecraft:lever");
    const sources = swapSources(volume, plain);
    const swaps = swapCells(volume, sources, { [S]: { to: "minecraft:cyan_concrete" }, "minecraft:oak_log": { to: "minecraft:birch_log" } }, catalog);
    assert.deepEqual(states(swapVolume(volume, swaps, catalog)), ["minecraft:cyan_concrete", "minecraft:birch_log[axis=x]", "minecraft:lever"]);
    assert.deepEqual(states(volume), [S, "minecraft:oak_log[axis=x]", "minecraft:lever"]);
    assert.equal(swapVolume(volume, swapCells(volume, sources, { [S]: { to: S } }, catalog), catalog), volume);
  });

  it("moves shopping-list counts by role, keeps blocks left as built, and joins rows of the same block", () => {
    const rows = [
      { id: S, name: "Smooth Stone", count: 1 },
      { id: S, name: "Smooth Stone", count: 4, role: "power" },
      { id: "minecraft:cyan_concrete", name: "Cyan Concrete", count: 2, role: "power" },
      { id: S, name: "Smooth Stone", count: 3, role: "any" },
    ];
    const wire = "minecraft:redstone_wire[power=0]";
    const volume = row(S, wire, S, S, wire, S, "minecraft:air", S, "minecraft:air", S, "minecraft:air", S);
    const swapped = swappedRows(volume, swapSources(volume, plain), { [S]: { to: "minecraft:cyan_concrete" } }, catalog);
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
    const names = (query: string) => searchBlocks(list, query).map((block) => block.name);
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
    assert.deepEqual(chooseSwaps(volume, sources, {}, cyan, redstone), { "minecraft:stone": { to: cyan } });
    assert.deepEqual(chooseSwaps(volume, sources, { [S]: { to: "minecraft:gold_block" } }, cyan, redstone), { "minecraft:stone": { to: cyan }, [S]: { to: "minecraft:gold_block" } });
    assert.deepEqual(chooseSwaps(volume, sources, {}, cyan, { category: "medieval_houses" }), {});
    assert.deepEqual(chooseSwaps(volume, sources, {}, cyan, { category: "redstone", madeFrom: "x" }), {});
    assert.deepEqual(chooseSwaps(volume, [], {}, cyan, redstone), {});
  });

  it("does not carry over a block that could break the build, and says why", () => {
    const wool = "minecraft:white_wool";
    const sculk = row(S, "minecraft:sculk_sensor[power=0]", wool);
    const sources = swapSources(sculk, plain);
    assert.deepEqual(sources.filter((s) => s.solid).map((s) => s.id), [S], "wool there is part of the circuit");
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

describe("swapping any block", () => {
  const swap = (volume: SchematicVolume, choice: Record<string, string>, held = false) => {
    const swaps: SwapChoice = Object.fromEntries(Object.entries(choice).map(([from, to]) => [mc(from), { to: mc(to), held }]));
    const sources = swapSources(volume, plain);
    return { volume: swapVolume(volume, swapCells(volume, sources, swaps, catalog), catalog), sources, swaps };
  };
  const result = (volume: SchematicVolume, choice: Record<string, string>) => states(swap(volume, choice).volume).map((state) => state.slice(10));

  it("keeps every setting within a shape, drawn or not", () => {
    const stairs = "[facing=east,half=top,shape=inner_left,waterlogged=true]";
    assert.deepEqual(result(row(mc(`oak_stairs${stairs}`)), { oak_stairs: "brick_stairs" }), [`brick_stairs${stairs}`]);
  });

  it("carries only the direction to another shape, where it fits", () => {
    assert.deepEqual(result(row(mc("chest[facing=west,type=left,waterlogged=false]")), { chest: "barrel" }), ["barrel[facing=west]"]);
    assert.deepEqual(result(row(mc("barrel[facing=up,open=false]")), { barrel: "chest" }), ["chest[facing=north,type=single]"]);
    assert.deepEqual(result(row(mc("oak_stairs[facing=east,half=top,shape=straight]")), { oak_stairs: "stone" }), ["stone"]);
  });

  it("keeps water where the new shape can hold it, and says when it is lost", () => {
    const wet = row(mc("oak_stairs[facing=east,half=top,shape=straight,waterlogged=true]"));
    assert.match(result(wet, { oak_stairs: "oak_fence" })[0], /^oak_fence\[.*waterlogged=true/);
    assert.deepEqual(result(wet, { oak_stairs: "stone" }), ["stone"]);
    const warnings = (to: string) => swapWarnings(wet, swapSources(wet, plain)[0], { to: mc(to), held: false }, catalog);
    assert.ok(warnings("stone").includes("One of these has water in it, which is lost."));
    assert.deepEqual(warnings("oak_fence"), []);
  });

  it("keeps wall torches on the wall and floor torches on the floor", () => {
    assert.deepEqual(result(row(mc("wall_torch[facing=south]"), mc("torch")), { torch: "soul_torch" }), ["soul_wall_torch[facing=south]", "soul_torch"]);
  });

  it("joins fences and walls as the old ones did, or to the blocks beside them", () => {
    assert.deepEqual(result(row(mc("oak_fence[east=true,north=false,south=false,waterlogged=false,west=false]")), { oak_fence: "stone_wall" }), ["stone_wall[east=low,north=none,south=none,up=true,west=none]"]);
    assert.deepEqual(result(row(S, mc("oak_slab[type=bottom]"), mc("oak_slab[type=bottom]"), "minecraft:air"), { oak_slab: "oak_fence" }).slice(1, 3), [
      "oak_fence[east=true,north=false,south=false,west=true]",
      "oak_fence[east=false,north=false,south=false,west=true]",
    ]);
  });

  it("leaves out item frames, piston heads and extended pistons, and marks blocks that fill two spaces", () => {
    const volume = row(mc("item_frame[facing=up]"), mc("piston[extended=true,facing=up]"), mc("piston_head[facing=up]"), mc("oak_door[half=lower]"), mc("oak_door[half=upper]"));
    assert.deepEqual(swapSources(volume, plain).map(({ id, cells, twoCells }) => [id, cells, twoCells]), [[mc("oak_door"), [3, 4], true]]);
    assert.equal(catalog.blocks.get(mc("oak_door"))!.twoCells, true);
    assert.deepEqual(result(row(mc("oak_door[half=lower]"), mc("oak_door[half=upper]")), { oak_door: "birch_door" }), ["birch_door[half=lower]", "birch_door[half=upper]"]);
  });

  it("swaps solid blocks touching a piston only when asked", () => {
    const volume = row(S, "minecraft:air", S, mc("piston[extended=false,facing=up]"));
    assert.deepEqual(states(swap(volume, { smooth_stone: "stone" }).volume).slice(0, 3), [mc("stone"), "minecraft:air", S]);
    assert.deepEqual(states(swap(volume, { smooth_stone: "stone" }, true).volume).slice(0, 3), [mc("stone"), "minecraft:air", mc("stone")]);
  });

  it("keeps what a chest holds in another chest, and drops it in anything else", () => {
    const volume = { ...row(mc("chest[facing=north,type=single]")), contents: new Map([[0, { items: [{ slot: 0, id: "clock", count: 1 }] }]]) };
    assert.equal(swap(volume, { chest: "copper_chest" }).volume.contents!.size, 1);
    const barrel = swap(volume, { chest: "barrel" });
    assert.equal(barrel.volume.contents!.size, 0);
    assert.equal(volume.contents.size, 1);
    assert.match(swapWarnings(volume, barrel.sources[0], barrel.swaps[mc("chest")], catalog).join(), /One of these holds something/);
  });

  it("counts items as the game does: a double slab is two, a door one", () => {
    assert.deepEqual([mc("oak_slab[type=double]"), mc("oak_door[half=upper]"), mc("candle[candles=3]"), S].map(itemsFor), [2, 0, 3, 1]);
    const slabs = row(mc("oak_slab[type=double]"), mc("oak_slab[type=top]"));
    const { sources, swaps } = swap(slabs, { oak_slab: "stone" });
    const rows = [{ id: mc("oak_slab"), name: "Oak Slab", count: 3 }];
    assert.deepEqual(swapMaterials(rows, swappedRows(slabs, sources, swaps, catalog)), [{ id: mc("stone"), name: "Stone", count: 2, role: undefined }]);
  });

  it("says when a swap could change how a circuit works", () => {
    const volume = row(S, mc("oak_stairs[facing=north,half=bottom,shape=straight]"), mc("hopper[facing=down]"));
    const changes = (choice: Record<string, string>) => {
      const { sources, swaps } = swap(volume, choice);
      return changesCircuit(sources, swaps, catalog);
    };
    const tries: Record<string, string>[] = [{ smooth_stone: "oak_log" }, { oak_stairs: "brick_stairs" }, { oak_stairs: "stone" }, { hopper: "stone" }];
    assert.deepEqual(tries.map(changes), [false, false, true, true]);
    const { sources, swaps } = swap(volume, { hopper: "sand" });
    assert.match(swapWarnings(volume, sources.find((s) => s.id === mc("hopper"))!, swaps[mc("hopper")], catalog).join(), /working part.*falls/);
  });

  it("still offers solid blocks from assets exported before every block was on offer", () => {
    const old = swapCatalog({ solids: [["minecraft:stone", "Stone", 1], ["minecraft:oak_log[axis=y]", "Oak Log", 1]] });
    const volume = row(mc("stone"), mc("oak_log[axis=x]"));
    assert.equal(old.complete, false);
    assert.deepEqual(swapCells(volume, swapSources(volume, () => true), { [mc("stone")]: { to: mc("oak_log") } }, old), [{ to: mc("oak_log[axis=y]"), cells: [0] }]);
  });
});
